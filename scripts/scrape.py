#!/usr/bin/env python3
"""PC Build TN price scraper (stdlib only, no pip installs needed).

Fetches component listings from Tunisian stores (Tunisianet, Spacenet, Wiki),
curates them into data/products.json + data/products.js.

Safety rules for scheduled runs:
- Polite: normal browser UA, 1s sleep between requests, 20s timeout, max 2 retries.
- Per-store merge: a store's products are replaced only if that store scraped
  successfully with a sane product count. Failed stores keep their last good data.
- If every store fails, exit non-zero and change nothing.
- Products are validated (required fields, price > 0) before writing;
  writes are atomic (temp file + rename).
- MyTek is not scraped: it answers scraping with HTTP 403, so it is simply
  absent from STORES (there is no MyTek handling to "skip gracefully").
"""
import datetime
import gzip
import html
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0 Safari/537.36")
SLEEP_S = 1.0
TIMEOUT_S = 20
MAX_RETRIES = 2

STORES = {
    "Spacenet": "https://spacenet.tn/recherche?controller=search&s={q}",
    "Tunisianet": "https://www.tunisianet.com.tn/recherche?controller=search&s={q}",
    "Wiki": "https://wiki.tn/?s={q}&post_type=product",
}
QUERIES = {
    "cpu": ["ryzen 5 5600", "ryzen 5 5500", "ryzen 5 7500", "i5 12400F", "i3 12100F", "ryzen 7 5700"],
    "motherboard": ["carte mere B550", "carte mere B650", "carte mere H610", "carte mere B760", "carte mere A520"],
    "ram": ["barrette memoire DDR4 16Go", "barrette memoire DDR5 16Go", "barrette memoire DDR4 32Go", "barrette memoire DDR5 32Go"],
    "gpu": ["RTX 4060", "RX 6600", "RTX 3050", "GTX 1660 super"],
    "ssd": ["SSD NVMe 1To", "SSD NVMe 512Go"],
    "psu": ["alimentation 650W 80 plus", "alimentation 550W 80 plus"],
    "case": ["boitier gamer ATX"],
}
CATEGORIES = ["cpu", "motherboard", "ram", "gpu", "ssd", "psu", "case"]


def fetch(url):
    """GET with retries on network errors / 5xx. Returns decoded HTML."""
    last_err = None
    for attempt in range(MAX_RETRIES + 1):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA,
                "Accept": "text/html,application/xhtml+xml",
                "Accept-Language": "fr,en;q=0.8",
                "Accept-Encoding": "gzip",
            })
            with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:
                body = resp.read()
                if resp.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
                return body.decode("utf-8", "ignore")
        except urllib.error.HTTPError as e:
            last_err = e
            if e.code < 500:  # 403/404 etc: retrying will not help
                raise
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            last_err = e
        if attempt < MAX_RETRIES:
            time.sleep(2 * (attempt + 1))
    raise last_err


def parse_price(text):
    """Parse Tunisian price formats to DT (float) or None.

    Stores mix separators: "1.499" and "1 499" mean 1499 DT (dot/space =
    thousands), "1.499,000" and "1 499,000 DT" mean 1499.000 DT (comma =
    decimal, millimes), WooCommerce "699.000" means 699 DT (dot + exactly
    3 digits = millimes), "1499.000" likewise, "289,500" means 289.5 DT.
    Rule: a trailing separator followed by exactly 3 digits is millimes
    when the integer part has no other separator grouping ambiguity;
    a dot followed by 3 digits with a 1-3 digit head and nothing after
    is a thousands separator only when head < 100 ("1.499" -> 1499)
    but millimes when head >= 100 ("699.000" -> 699, "1499.000" -> 1499).
    """
    if text is None:
        return None
    p = str(text).replace("\u202f", "").replace("\xa0", "").replace(" ", "")
    p = re.sub(r"(?i)dt|tnd", "", p).strip()
    if not re.fullmatch(r"[\d.,]+", p or ""):
        return None
    if "," in p:
        # Comma is the decimal separator; dots before it are thousands.
        head, _, tail = p.rpartition(",")
        head = head.replace(".", "")
        if not head.isdigit() or not tail.isdigit():
            return None
        # ",000" millimes -> integer dinars; ",500" -> .5 DT
        return float(head) + int(tail.ljust(3, "0")[:3]) / 1000 if len(tail) <= 3 else None
    if "." in p:
        parts = p.split(".")
        if len(parts) > 2:  # 1.499.000 style grouping
            if all(len(x) == 3 for x in parts[1:]):
                # "1.499.500" = 1499.500 DT: last group is millimes.
                return float("".join(parts)) / 1000
            return None
        head, tail = parts
        if len(tail) == 3 and tail.isdigit():
            if len(head) <= 2:
                return float(head + tail)  # "1.499" / "12.499" thousands
            return float(head) + int(tail) / 1000  # "699.000" millimes
        try:
            return float(p)
        except ValueError:
            return None
    return float(p)


def parse_prestashop(page, store):
    out = []
    if store == "Tunisianet":
        # Specific parser first (carries stock); generic regex would
        # duplicate the same listings without stock, so never run both.
        for m in re.finditer(
                r'<a[^>]+href="(https://www\.tunisianet\.com\.tn/[^"]+\.html)"[^>]*title="([^"]{8,140})"[^>]*>.*?'
                r'(En stock|Rupture de stock|Hors stock|stock_availability).*?itemprop="price" class="price">\s*([\d\s\u202f.,]+)\s*DT',
                page, re.S):
            out.append((m.group(2), m.group(1), m.group(4), m.group(3)))
        if not out:
            for m in re.finditer(
                    r'class="h3 product-title"[^>]*><a href="([^"]+)"[^>]*>([^<]+)</a>.*?class="price">\s*([\d\s\u202f.,]+)\s*DT',
                    page, re.S):
                out.append((m.group(2), m.group(1), m.group(3), None))
        return out
    for m in re.finditer(
            r'class="product_name"\s*><a href="([^"]+)">\s*([^<]+)</a>.*?class="price">\s*([\d\s\u202f.,]+)\s*DT',
            page, re.S):
        out.append((m.group(2), m.group(1), m.group(3), None))
    return out


def parse_wiki(page):
    """WooCommerce: li.product blocks carry instock/outofstock classes."""
    out = []
    for block in re.finditer(r'<li class="([^"]*\bproduct\b[^"]*)"(.*?)</li>', page, re.S):
        classes, body = block.group(1), block.group(2)
        link = re.search(r'href="(https://wiki\.tn/[^"]+)"', body)
        title = re.search(r'woocommerce-loop-product__title[^>]*>([^<]+)<', body) \
            or re.search(r'<h2[^>]*>([^<]+)</h2>', body)
        price = re.search(r'woocommerce-Price-amount amount"><bdi>\s*([\d\s\u202f.,]+)', body)
        if not (link and title and price):
            continue
        stock = "En stock" if "instock" in classes else \
            "Rupture de stock" if "outofstock" in classes else None
        out.append((title.group(1), link.group(1), price.group(1), stock))
    return out


def scrape_store(store):
    """Returns (raw_items, errors). Raw item: dict with name/url/price/store/category/stock_raw."""
    raw, errors = [], []
    for cat, queries in QUERIES.items():
        for q in queries:
            url = STORES[store].format(q=urllib.parse.quote_plus(q))
            try:
                page = fetch(url)
                items = parse_wiki(page) if store == "Wiki" else parse_prestashop(page, store)
                for name, href, price_text, stock in items[:12]:
                    price = parse_price(price_text)
                    if price is None or price < 20:
                        continue
                    raw.append({
                        "name": html.unescape(re.sub(r"\s+", " ", name)).strip(),
                        "url": html.unescape(href),
                        "price": price,
                        "store": store,
                        "category": cat,
                        "stock_raw": stock,
                    })
            except Exception as e:  # one bad query must not kill the store
                errors.append(f"{cat}/{q}: {e}")
            time.sleep(SLEEP_S)
    return raw, errors


# --- Curation: prices/names/URLs/stock come only from fetched pages.
# --- Specs/perf are derived from the lookup tables below keyed by model
# --- name. A CPU/GPU whose model is not in the table is SKIPPED, never
# --- assigned invented specs (a store typo like "Ryzen 5 7500X3D", which
# --- is not a real AMD SKU, must not be laundered into authoritative data).
BAD = re.compile(r"pc portable|pc de bureau|pc gamer|setup|mini pc|so-dimm|pour nb|notebook|"
                 r"smartphone|tablette|webcam|casque|écouteur|souris|clavier|imprimante|"
                 r"haut parleur|chargeur|gloss|fond de teint|convertisseur", re.I)
CPU = [  # pattern, modelKey, socket, tdp, cores, perf, igpu
    (r"5600GT", "ryzen5-5600gt", "AM4", 65, 6, 62, True),
    (r"5700G", "ryzen7-5700g", "AM4", 65, 8, 66, True),
    (r"5700X", "ryzen7-5700x", "AM4", 105, 8, 72, False),
    (r"5600X", "ryzen5-5600x", "AM4", 105, 6, 64, False),
    (r"5600", "ryzen5-5600", "AM4", 65, 6, 60, False),
    (r"5500", "ryzen5-5500", "AM4", 65, 6, 54, False),
    (r"7500F", "ryzen5-7500f", "AM5", 65, 6, 70, False),
    (r"9700X", "ryzen7-9700x", "AM5", 65, 8, 85, True),
    (r"14400F", "i5-14400f", "LGA1700", 65, 10, 68, False),
    (r"12400F", "i5-12400f", "LGA1700", 65, 6, 62, False),
    (r"12100F", "i3-12100f", "LGA1700", 58, 4, 48, False)]
GPU = [(r"4070 SUPER", "rtx4070s", 220, 95), (r"4070", "rtx4070", 200, 90),
       (r"5070", "rtx5070", 250, 94), (r"5060", "rtx5060", 145, 78),
       (r"4060 Ti.*16\s*G", "rtx4060ti-16gb", 165, 76),
       (r"4060 Ti", "rtx4060ti-8gb", 160, 74), (r"4060", "rtx4060", 115, 70),
       (r"RX ?7600", "rx7600", 165, 66), (r"RX ?6600", "rx6600", 132, 58),
       (r"3060", "rtx3060", 170, 55),
       (r"3050.*6\s*G", "rtx3050-6gb", 70, 34),
       (r"3050.*8\s*G", "rtx3050-8gb", 130, 42),
       (r"1660", "gtx1660s", 125, 40)]
MB = [(r"A520", "AM4", "DDR4", 35), (r"B550", "AM4", "DDR4", 50),
      (r"B650", "AM5", "DDR5", 60), (r"B840", "AM5", "DDR5", 55),
      (r"H610", "LGA1700", None, 35), (r"B760", "LGA1700", None, 55)]


def slugify(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


_MB_DROP = {"carte", "mere", "gamer", "amd", "intel", "micro", "atx", "matx",
            "m", "am4", "am5", "lga1700", "lga", "1700", "ultra", "durable",
            "rev", "wifi6", "ddr4", "ddr5"}


def motherboard_model_key(name, ram_type=None):
    """Normalized same-board key across stores.

    Keeps brand + chipset/model tokens + DDR type (H610M-E DDR4 and DDR5
    are different boards); drops store phrasing ("Carte mère", "Gamer"),
    socket/form-factor words, marketing suffixes ("Ultra Durable") and
    SKU codes in parentheses. No length truncation.
    """
    n = re.sub(r"\([^)]*\)", " ", name.lower())
    n = n.replace("è", "e").replace("é", "e")
    ddr = "ddr5" if "ddr5" in n else "ddr4" if "ddr4" in n else (ram_type or "").lower()
    tokens = [t for t in slugify(n).split("-") if t and t not in _MB_DROP
              and not re.fullmatch(r"\d{3}-[a-z0-9]{4}.*", t)]
    # Merge split model tokens: "a520m k" == "a520m-k", "h610m e" == "h610m-e"
    merged = []
    for t in tokens:
        if merged and len(t) == 1 and re.search(r"\d", merged[-1]):
            merged[-1] += t
        else:
            merged.append(t)
    key = "-".join(merged)
    if ddr and not key.endswith(ddr):
        key = f"{key}-{ddr}" if key else ddr
    return key


# Cases whose form factor is known despite no hint in the store title.
CASE_KNOWN = [(r"masterbox nr400|nr400", ["mATX"])]


def case_form_factors(name):
    """Form factors a case fits, or [] when unknown (never assume ATX)."""
    for pat, ff in CASE_KNOWN:
        if re.search(pat, name, re.I):
            return list(ff)
    micro = re.search(r"micro|mini|m-atx|matx|micro-tour|mini tour", name, re.I)
    atx = re.search(r"(?<!micro[- ])(?<!m-)\batx\b|moyen tour|mid[- ]?tower", name, re.I)
    if micro and atx:
        return ["ATX", "mATX"]
    if micro:
        return ["mATX"]
    if atx:
        return ["ATX", "mATX"]
    return []


def curate(raw):
    out = []
    for r in raw:
        name, cat = r["name"], r["category"]
        if BAD.search(name):
            continue
        p = {"name": name, "price": r["price"], "store": r["store"], "url": r["url"],
             "category": cat,
             "inStock": True if r.get("stock_raw") == "En stock"
             else False if r.get("stock_raw") else None}
        n = name.upper()
        if cat == "cpu":
            if not re.search(r"processeur", name, re.I):
                continue
            m = next((c for c in CPU if re.search(c[0], name, re.I)), None)
            if not m:
                continue
            p.update(modelKey=m[1], socket=m[2], tdp=m[3], cores=m[4], perf=m[5], igpu=m[6])
        elif cat == "motherboard":
            if not re.search(r"carte m", name, re.I):
                continue
            m = next((c for c in MB if re.search(c[0], name, re.I)), None)
            if not m:
                continue
            ram_type = m[2] or ("DDR5" if "DDR5" in n else "DDR4" if "DDR4" in n else None)
            p.update(modelKey=motherboard_model_key(name, ram_type), socket=m[1],
                     ramType=ram_type, perf=m[3],
                     formFactor="mATX" if re.search(r"micro|matx|m-atx", name, re.I)
                     or re.search(r"[A-Z]\d{3}M", n) else "ATX")
        elif cat == "ram":
            if not re.search(r"bar+ette|mémoire|memoire|ram", name, re.I):
                continue
            gb = 32 if re.search(r"(2\s*x\s*16|32)\s*Go", name, re.I) else \
                16 if re.search(r"(2\s*x\s*8|16)\s*Go", name, re.I) else \
                8 if re.search(r"8\s*Go", name, re.I) else None
            if not gb or not re.search(r"DDR[45]", n):
                continue
            p.update(modelKey=slugify(name),
                     ramType="DDR5" if "DDR5" in n else "DDR4" if "DDR4" in n else None,
                     capacityGB=gb, perf={8: 30, 16: 55, 32: 85}[gb])
        elif cat == "gpu":
            if not re.search(r"carte graphique|geforce|radeon", name, re.I):
                continue
            m = next((g for g in GPU if re.search(g[0], name, re.I)), None)
            if not m:
                continue
            p.update(modelKey=m[1], tdp=m[2], perf=m[3])
        elif cat == "ssd":
            if not re.search(r"ssd", name, re.I) or not re.search(r"nvme|m\.2", name, re.I):
                continue
            tb = re.search(r"(1|2)\s*(To|TB)", name, re.I)
            gb = 2000 if tb and tb.group(1) == "2" else 1000 if tb else \
                512 if re.search(r"512|500", name) else None
            if not gb:
                continue
            p.update(modelKey=slugify(name), capacityGB=gb, perf=70 if gb >= 1000 else 50)
        elif cat == "psu":
            if not re.search(r"alimentation", name, re.I):
                continue
            w = re.search(r"(\d{3,4})\s*(W|Watts)", name, re.I)
            if not w or int(w.group(1)) < 500 or r["price"] < 90:
                continue
            p.update(modelKey=slugify(name), wattage=int(w.group(1)),
                     perf=min(80, int(w.group(1)) // 10))
        elif cat == "case":
            if not re.search(r"bo[iî]tier", name, re.I):
                continue
            p.update(modelKey=slugify(name), perf=40,
                     formFactors=case_form_factors(name))
        out.append(p)
    # dedup same store+url, cap per category (cheapest first, max 2 per model+store)
    seen = {(p["store"], p["url"]): p for p in out}
    final = []
    for cat in CATEGORIES:
        items = sorted((p for p in seen.values() if p["category"] == cat),
                       key=lambda x: x["price"])
        kept, per_model = [], {}
        for p in items:
            core = re.sub(r"-(rgb|noir|black|blanc|white)", "", p["modelKey"]) \
                if cat == "case" else p["modelKey"]
            k = (core, p["store"])
            # Same store listing the same case/board twice (e.g. MSI MAG
            # FORGE M100R twice at Tunisianet) is one product, keep cheapest.
            limit = 1 if cat in ("case", "motherboard") else 2
            if per_model.get(k, 0) >= limit:
                continue
            per_model[k] = per_model.get(k, 0) + 1
            kept.append(p)
            if len(kept) >= 20:
                break
        final += kept
    return final


def _subgroup(p):
    """Diversity key so caps never wipe out a whole platform (e.g. AM5/DDR5)."""
    cat = p["category"]
    if cat in ("cpu", "motherboard"):
        return (p.get("socket"), p.get("ramType"))
    if cat == "ram":
        return (p.get("ramType"), p.get("capacityGB"))
    if cat == "gpu":
        return (p.get("modelKey"),)
    if cat == "ssd":
        return (p.get("capacityGB"),)
    if cat == "psu":
        return (p.get("wattage"),)
    return (tuple(p.get("formFactors", [])),)


def cap_categories(products, cap=24):
    """Cap each category, round-robin across subgroups, cheapest first."""
    out = []
    for cat in CATEGORIES:
        groups = {}
        for p in sorted((x for x in products if x["category"] == cat),
                        key=lambda x: x["price"]):
            groups.setdefault(_subgroup(p), []).append(p)
        kept = []
        while len(kept) < cap and any(groups.values()):
            for key in list(groups):
                if groups[key] and len(kept) < cap:
                    kept.append(groups[key].pop(0))
        out += kept
    return out


def validate(products):
    for p in products:
        for field in ("name", "price", "store", "url", "category", "modelKey"):
            if not p.get(field):
                return f"missing {field}: {p}"
        if not isinstance(p["price"], (int, float)) or p["price"] <= 0:
            return f"bad price: {p}"
        if p["category"] not in CATEGORIES:
            return f"bad category: {p}"
    return None


def load_existing():
    path = DATA_DIR / "products.json"
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (ValueError, OSError):
            pass
    return {"fetchedAt": None, "currency": "DT", "products": []}


def atomic_write(path, text):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def main():
    existing = load_existing()
    old_by_store = {}
    for p in existing.get("products", []):
        old_by_store.setdefault(p["store"], []).append(p)

    today = datetime.date.today().isoformat()
    merged, updated, kept_old = [], [], []
    for store in STORES:
        raw, errors = scrape_store(store)
        curated = [p for p in curate(raw) if p["store"] == store]
        old_count = len(old_by_store.get(store, []))
        # Sane-count guard: a layout change returning a handful of items must
        # not wipe out a healthy dataset.
        threshold = max(5, int(old_count * 0.4))
        if len(curated) >= threshold and not validate(curated):
            merged += curated
            updated.append(store)
            print(f"{store}: OK, {len(curated)} products (was {old_count}), "
                  f"{len(errors)} query errors")
        else:
            merged += old_by_store.get(store, [])
            kept_old.append(store)
            print(f"{store}: FAILED/thin ({len(curated)} curated, need >= {threshold}, "
                  f"{len(errors)} query errors) - keeping {old_count} previous products",
                  file=sys.stderr)
            for e in errors[:5]:
                print(f"  {e}", file=sys.stderr)

    if not updated:
        print("All stores failed; data left unchanged.", file=sys.stderr)
        return 1

    # Category-collapse guard: if a category nearly vanishes vs previous data
    # (e.g. a store changed its search), keep the previous products for it.
    from collections import Counter
    old_cats = Counter(p["category"] for p in existing.get("products", []))
    new_cats = Counter(p["category"] for p in merged)
    for cat in CATEGORIES:
        if old_cats[cat] >= 5 and new_cats[cat] < max(2, old_cats[cat] * 0.4):
            print(f"WARNING: category {cat} collapsed {old_cats[cat]} -> {new_cats[cat]}; "
                  f"keeping previous {cat} products", file=sys.stderr)
            merged = [p for p in merged if p["category"] != cat] + \
                [p for p in existing["products"] if p["category"] == cat]
    merged = cap_categories(merged)

    err = validate(merged)
    if err:
        print(f"Validation failed, data left unchanged: {err}", file=sys.stderr)
        return 1

    merged.sort(key=lambda p: (CATEGORIES.index(p["category"]), p["price"]))
    for i, p in enumerate(merged):
        p["id"] = f"p{i}"
    stores_updated = dict(existing.get("storesUpdated", {}))
    for store in updated:
        stores_updated[store] = today
    data = {"fetchedAt": today, "currency": "DT",
            "storesUpdated": stores_updated, "products": merged}

    DATA_DIR.mkdir(exist_ok=True)
    atomic_write(DATA_DIR / "products.json",
                 json.dumps(data, ensure_ascii=False, indent=1) + "\n")
    atomic_write(DATA_DIR / "products.js",
                 "window.PC_BUILD_TN_DATA = " + json.dumps(data, ensure_ascii=False) + ";\n")

    from collections import Counter
    print(f"Done: {len(merged)} products total "
          f"{dict(Counter(p['store'] for p in merged))}; "
          f"updated={updated} kept_previous={kept_old}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
