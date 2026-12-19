#!/usr/bin/env python3
"""PC Build TN price scraper (stdlib only, no pip installs needed).

Fetches component listings from Tunisian stores (Tunisianet, Spacenet, Wiki,
SBS Informatique, Mega PC),
curates them into data/products.json + data/products.js.

Safety rules for scheduled runs:
- Polite + honest: PCBuildTNBot UA with site URL (verified 2026-12-18:
  all 5 stores answer it with HTTP 200), 1s sleep, 20s timeout, max 2
  retries, capped response sizes. Robots note: Spacenet/SBS/Wiki
  robots.txt disallow their search endpoints (checked 2026-12-18 via
  robotparser); Tunisianet allows, MegaPC's robots intent is Allow: /
  (duplicate groups confuse parsers). Category/sitemap product-page
  scraping for the three would mean far more requests per day, so for
  now search pages are used at low daily volume with an honest UA;
  asking the stores for permission/a feed is the proper fix. No
  paywalls/auth are bypassed (none involved).
- Per-store merge: a store's products are replaced only if that store scraped
  successfully with a sane product count. Failed stores keep their last good data.
- If every store fails, exit non-zero and change nothing.
- Products are validated (required fields, price > 0) before writing;
  writes are atomic (temp file + rename).
- MyTek and Skymil (skymil-shop.com) are not scraped: both answer scraping
  with HTTP 403, so they are absent from STORES. We do not fight bot walls.
- Mega PC search/category pages are client-rendered, so it is scraped via
  its public sitemap: candidate product URLs are selected by slug keywords
  and each product page's JSON-LD offer (name/price/availability) is read.
- Limited deals: search pages publish barred (old) prices on Spacenet,
  Tunisianet, SBS (regular-price) and Wiki (del/ins + onsale badge);
  Mega PC only flags enPromo, no old price. No store publishes a promo
  end date on search pages; PrestaShop product pages embed
  specific_prices from/to, so promo items from those stores get one
  extra product-page fetch for honest deal dates. SEO priceValidUntil
  values (2026-12-31 / 2027-...) are boilerplate, never used as deal ends.
  firstSeen/priceChangedAt are tracked across scrapes so a price drop
  can honestly say "since <date>" even with no published end date.
- Wiki stock badges: Wiki search blocks sometimes omit a badge that is
  printed only on the product page (e.g. "En Arrivage" over the image),
  leaving stock unknown. Unknown-stock Wiki listings therefore get a
  capped, polite product-page check scoped to the main product area
  before related products, so another product's badge cannot leak in.
"""
import datetime
import gzip
import math
import http.client
import io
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
UA = "PCBuildTNBot/3.4.0 (+https://pc-build-tn.netlify.app/)"
MAX_PAGE_BYTES = 3 * 1024 * 1024      # search/product pages (largest seen ~1.5MB)
MAX_SITEMAP_BYTES = 10 * 1024 * 1024
MAX_NAME_CHARS = 200
# Exact product-link hosts per store (verified against current data
# 2026-12-18). Store data is untrusted: a listing URL pointing anywhere
# else (javascript:, phishing lookalike, protocol-relative) is dropped.
STORE_HOSTS = {
    "Tunisianet": {"tunisianet.com.tn", "www.tunisianet.com.tn"},
    "Spacenet": {"spacenet.tn"},
    "Wiki": {"wiki.tn"},
    "SBS": {"sbsinformatique.com", "www.sbsinformatique.com"},
    "MegaPC": {"megapc.tn"},
}
# Plausible price bounds (DT) for validation; quarantine floors below are
# stricter and only flag, never reject a whole store.
PRICE_BOUNDS = {"cpu": (20, 5000), "motherboard": (20, 5000), "ram": (20, 5000),
                "gpu": (20, 15000), "ssd": (20, 5000), "psu": (20, 3000),
                "case": (20, 3000), "cooler": (10, 2000),
                "monitor": (50, 8000)}
PRICE_FLOORS = {"cpu": 150, "motherboard": 80, "ram": 60, "gpu": 250,
                "ssd": 80, "psu": 60, "case": 35, "cooler": 20,
                "monitor": 150}
SLEEP_S = 1.0
TIMEOUT_S = 20
MAX_RETRIES = 2

STORES = {
    "Spacenet": "https://spacenet.tn/recherche?controller=search&s={q}",
    "Tunisianet": "https://www.tunisianet.com.tn/recherche?controller=search&s={q}",
    "Wiki": "https://wiki.tn/?s={q}&post_type=product",
    "SBS": "https://www.sbsinformatique.com/recherche?controller=search&s={q}",
    "MegaPC": None,  # sitemap + product-page JSON-LD, see scrape_megapc()
}
QUERIES = {
    "cpu": ["ryzen 5 5600", "ryzen 5 5500", "ryzen 5 7500", "i5 12400F", "i3 12100F", "ryzen 7 5700"],
    "motherboard": ["carte mere B550", "carte mere B650", "carte mere H610", "carte mere B760", "carte mere A520"],
    "ram": ["barrette memoire DDR4 16Go", "barrette memoire DDR5 16Go",
            "barrette memoire DDR4 32Go", "barrette memoire DDR5 32Go",
            "kit memoire DDR4 2x8Go", "kit memoire DDR5 2x16Go",
            "barrette memoire DDR4 2x16Go", "barrette memoire DDR5 2x8Go"],
    "gpu": ["RTX 4060", "RX 6600", "RTX 3050", "GTX 1660 super",
            "RTX 5060", "RTX 5060 Ti", "RTX 4070", "RX 7600",
            "RTX 3060", "RTX 5050", "carte graphique gaming"],
    "monitor": ["ecran gamer 24 pouces 144Hz", "ecran 24 pouces IPS",
                "ecran gamer 27 pouces", "moniteur gaming 27 pouces QHD",
                "ecran PC 22 pouces"],
    "ssd": ["SSD NVMe 1To", "SSD NVMe 512Go"],
    "psu": ["alimentation 650W 80 plus", "alimentation 550W 80 plus"],
    "case": ["boitier gamer ATX"],
    "cooler": ["refroidisseur processeur AM4 AM5", "ventirad CPU LGA1700",
               "refroidisseur CPU air cooler"],
}
CATEGORIES = ["cpu", "motherboard", "ram", "gpu", "ssd", "psu", "case", "cooler"]
# Monitor is an optional complete-setup extra, never part of the tower
# search; it is scraped/curated/capped/validated alongside the tower cats.
ALL_CATEGORIES = CATEGORIES + ["monitor"]


def valid_product_url(url, store):
    """True only for https URLs on the named store's exact host(s).

    Rejects javascript:/data:, protocol-relative, credentials,
    non-standard ports, whitespace/control characters, lookalike hosts.
    """
    if not isinstance(url, str) or not url or len(url) > 2048:
        return False
    if any(ord(c) <= 0x20 or ord(c) == 0x7f for c in url):
        return False
    try:
        u = urllib.parse.urlparse(url)
        port = u.port
    except ValueError:
        return False
    return (u.scheme == "https" and not u.username and not u.password
            and port in (None, 443)
            and (u.hostname or "").lower() in STORE_HOSTS.get(store, set()))


def clean_name(name):
    """Strip control chars, collapse whitespace, cap length (untrusted)."""
    name = re.sub(r"[\x00-\x1f\x7f]", " ", str(name or ""))
    return re.sub(r"\s+", " ", name).strip()[:MAX_NAME_CHARS]


class _RedirectGuard(urllib.request.HTTPRedirectHandler):
    """Validate every redirect hop against the store host allowlist."""
    def __init__(self, store):
        self.store = store

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if self.store and not valid_product_url(newurl, self.store):
            raise urllib.error.HTTPError(
                newurl, code, "redirect leaves store host allowlist", headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _read_capped(resp, max_bytes):
    chunks, total = [], 0
    while True:
        chunk = resp.read(65536)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise ValueError(f"response exceeds {max_bytes} bytes")
        chunks.append(chunk)
    return b"".join(chunks)


def fetch(url, store=None, max_bytes=MAX_PAGE_BYTES):
    """GET with retries on network errors / 5xx. Returns decoded HTML.

    When store is given, the URL and every redirect hop must stay on
    that store's https host allowlist (SSRF/phishing guard), and the
    final URL is re-validated. Body and decompressed sizes are capped.
    """
    if store and not valid_product_url(url, store):
        raise ValueError(f"URL not on {store} host allowlist: {url!r}")
    opener = urllib.request.build_opener(_RedirectGuard(store))
    last_err = None
    for attempt in range(MAX_RETRIES + 1):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA,
                "Accept": "text/html,application/xhtml+xml",
                "Accept-Language": "fr,en;q=0.8",
                "Accept-Encoding": "gzip",
            })
            with opener.open(req, timeout=TIMEOUT_S) as resp:
                if store and not valid_product_url(resp.geturl(), store):
                    raise ValueError(f"final URL left {store} allowlist: {resp.geturl()!r}")
                body = _read_capped(resp, max_bytes)
                if resp.headers.get("Content-Encoding") == "gzip":
                    # Cap during decompression, not after (zip-bomb guard).
                    body = gzip.GzipFile(fileobj=io.BytesIO(body)).read(max_bytes + 1)
                    if len(body) > max_bytes:
                        raise ValueError(f"decompressed body exceeds {max_bytes} bytes")
                return body.decode("utf-8", "ignore")
        except urllib.error.HTTPError as e:
            last_err = e
            if e.code < 500:  # 403/404 etc: retrying will not help
                raise
        except (urllib.error.URLError, TimeoutError, OSError,
                http.client.HTTPException) as e:  # incl. IncompleteRead (SBS gzip)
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


def _old_prices_by_url(page, anchor_re):
    """Map product URL -> barred (regular) price text from search blocks.

    Segments the page at each product-title anchor; a regular-price
    inside a product's segment belongs to that product (Spacenet puts it
    before the price, Tunisianet/SBS after, all inside the block).
    """
    anchors = list(re.finditer(anchor_re, page, re.S))
    out = {}
    for i, m in enumerate(anchors):
        end = anchors[i + 1].start() if i + 1 < len(anchors) else len(page)
        seg = page[m.start():min(end, m.start() + 6000)]
        old = re.search(r'class="regular-price">\s*([\d\s\u202f.,]+)\s*(?:DT|TND)', seg)
        if old:
            out[html.unescape(m.group(1))] = old.group(1)
    return out


def parse_promo_dates(page):
    """PrestaShop product page: specific_prices from/to -> (start, end).

    Dates are 'YYYY-MM-DD HH:MM:SS'; '0000-00-00' means unbounded.
    Returns (None, None) when no dated specific price is embedded.
    """
    m = re.search(r'"specific_prices":\{[^}]*?"from":"([^"]*)"[^}]*?"to":"([^"]*)"',
                  html.unescape(page))
    if not m:
        m = re.search(r'"specific_prices":\{[^}]*?"to":"([^"]*)"[^}]*?"from":"([^"]*)"',
                      html.unescape(page))
        if not m:
            return None, None
        m = type("M", (), {"group": lambda self, i, g=(m.group(2), m.group(1)): g[i - 1]})()
    def clean(v):
        v = (v or "")[:10]
        return v if re.fullmatch(r"20\d\d-\d\d-\d\d", v) else None
    return clean(m.group(1)), clean(m.group(2))


# "En arrivage" / preorder / backorder = not buyable yet. It must be
# excluded exactly like out-of-stock (a commenter caught it falling
# through to "stock unknown", which the optimizer treats as available).
ARRIVAGE_RE = re.compile(
    r"en arrivage|pr[ée]commande|pre[- ]?order|back[- ]?order|"
    r"sur commande|bient[ôo]t disponible|available-on-backorder", re.I)
OUT_OF_STOCK_RE = re.compile(
    r"rupture|hors stock|outofstock|out of stock|sold ?out|[ée]puis[ée]|indisponible", re.I)
IN_STOCK_RE = re.compile(r"en stock|instock|in stock", re.I)


def stock_label(text):
    """Normalize stock text/classes to a label, or None if undeclared.

    Order matters: WooCommerce backorder items often carry the instock
    class too, so arrivage wins over in-stock.
    """
    t = text or ""
    if ARRIVAGE_RE.search(t):
        return "En arrivage"
    if OUT_OF_STOCK_RE.search(t):
        return "Rupture de stock"
    if IN_STOCK_RE.search(t):
        return "En stock"
    return None


def parse_prestashop(page, store):
    out = []
    old_by_url = _old_prices_by_url(
        page, r'class="h3 product-title"[^>]*><a href="([^"]+)"') if store == "Tunisianet" else \
        _old_prices_by_url(page, r'class="product_name"\s*><a href="([^"]+)">')
    if store == "Tunisianet":
        # Specific parser first (carries stock); generic regex would
        # duplicate the same listings without stock, so never run both.
        for m in re.finditer(
                r'<a[^>]+href="(https://www\.tunisianet\.com\.tn/[^"]+\.html)"[^>]*title="([^"]{8,140})"[^>]*>.*?'
                r'(En arrivage|Pr[ée]commande|Sur commande|En stock|Rupture de stock|Hors stock|stock_availability).*?itemprop="price" class="price">\s*([\d\s\u202f.,]+)\s*DT',
                page, re.S):
            out.append((m.group(2), m.group(1), m.group(4), stock_label(m.group(3)),
                        old_by_url.get(html.unescape(m.group(1)))))
        if not out:
            for m in re.finditer(
                    r'class="h3 product-title"[^>]*><a href="([^"]+)"[^>]*>([^<]+)</a>.*?class="price">\s*([\d\s\u202f.,]+)\s*DT',
                    page, re.S):
                out.append((m.group(2), m.group(1), m.group(3), None,
                            old_by_url.get(html.unescape(m.group(1)))))
        return out
    for m in re.finditer(
            r'class="product_name"\s*><a href="([^"]+)">\s*([^<]+)</a>(.*?)class="price">\s*([\d\s\u202f.,]+)\s*DT',
            page, re.S):
        out.append((m.group(2), m.group(1), m.group(4), stock_label(m.group(3)),
                    old_by_url.get(html.unescape(m.group(1)))))
    return out


def parse_wiki(page):
    """WooCommerce: li.product blocks carry instock/outofstock classes."""
    out = []
    for block in re.finditer(r'<li class="([^"]*\bproduct\b[^"]*)"(.*?)</li>', page, re.S):
        classes, body = block.group(1), block.group(2)
        link = re.search(r'href="(https://wiki\.tn/[^"]+)"', body)
        title = re.search(r'woocommerce-loop-product__title[^>]*>([^<]+)<', body) \
            or re.search(r'<h2[^>]*>([^<]+)</h2>', body)
        # Sale items: <del>old</del> <ins>current</ins>. The first amount
        # on the block is the OLD price; current price is inside <ins>.
        ins = re.search(r'<ins[^>]*>.*?woocommerce-Price-amount amount"><bdi>\s*([\d\s\u202f.,]+)', body, re.S)
        dele = re.search(r'<del[^>]*>.*?woocommerce-Price-amount amount"><bdi>\s*([\d\s\u202f.,]+)', body, re.S)
        price = ins or re.search(r'woocommerce-Price-amount amount"><bdi>\s*([\d\s\u202f.,]+)', body)
        if not (link and title and price):
            continue
        stock = stock_label(classes + " " + re.sub(r"<[^>]+>", " ", body))
        out.append((title.group(1), link.group(1), price.group(1), stock,
                    dele.group(1) if dele and ins else None))
    return out


def _visible_text(fragment):
    fragment = re.sub(r"<(script|style|noscript|template|svg)\b.*?</\1>",
                      " ", fragment or "", flags=re.I | re.S)
    fragment = re.sub(r"<br\b[^>]*>", " ", fragment, flags=re.I)
    return re.sub(r"\s+", " ",
                  html.unescape(re.sub(r"<[^>]+>", " ", fragment))).strip()


def parse_wiki_product_stock(page):
    """Stock label from a Wiki product page's main product area.

    Wiki can print "En Arrivage" as a badge over the main product image
    while its search block carries no stock class at all. Scope strictly
    to the main product (gallery/summary/title/price) and cut before
    related/upsell/cross-sell sections: those contain other products'
    badges, which must never decide this listing's stock. Scripts and
    metadata are ignored (Wiki's Open Graph availability can say
    "instock" on an en-arrivage product).
    """
    page = html.unescape(page or "")
    page = re.sub(r"<!--.*?-->", " ", page, flags=re.S)
    page = re.sub(r"<(script|style|noscript|template|svg)\b.*?</\1>",
                  " ", page, flags=re.I | re.S)

    start = None
    for pat in (
            r"<(?:div|article|section)\b[^>]+(?:id=[\"']product-\d+[\"'][^>]*"
            r"class=[\"'][^\"']*\bproduct\b|class=[\"'][^\"']*\bproduct\b"
            r"[^\"']*\btype-product\b)",
            r"<[^>]+class=[\"'][^\"']*\bwoocommerce-product-gallery\b"):
        m = re.search(pat, page, re.I)
        if m:
            start = m.start() if start is None else min(start, m.start())
    if start is None:
        m = re.search(
            r"<[^>]+class=[\"'][^\"']*(?:\bsummary\b[^\"']*\bentry-summary\b|"
            r"\bproduct_title\b)", page, re.I)
        if not m:
            return None  # no identifiable main product: never guess
        # The gallery/badge sits before the title/summary in WooCommerce.
        start = max(0, m.start() - 40000)
    scope = page[start:]

    end = len(scope)
    for pat in (
            r"<[^>]+class=[\"'][^\"']*\brelated\b[^\"']*\bproducts\b",
            r"<[^>]+class=[\"'][^\"']*\b(?:upsells|cross-sells|"
            r"recently-viewed|woocommerce-tabs|site-footer)\b",
            r"<[^>]+id=[\"']tab-description\b",
            r"<footer\b",
            r">\s*(?:produits similaires|produits apparent[ée]s|"
            r"produits associ[ée]s|vous aimerez peut-[êe]tre|"
            r"related products)\b"):
        m = re.search(pat, scope, re.I)
        if m:
            end = min(end, m.start())
    scope = scope[:end]

    # Explicit badge/stock/availability elements first. Collecting them
    # together lets stock_label apply its priority (arrivage beats the
    # instock class WooCommerce also prints on backorder items).
    explicit = []
    for m in re.finditer(
            r"<([a-z][\w-]*)\b([^>]*(?:class|id)=[\"'][^\"']*"
            r"(?:^|[\s_-])(?:badge|stock|availability|arrivage|ribbon|label)"
            r"(?:[\s_-]|[\"'])[^\"']*[\"'][^>]*)>(.*?)</\1>",
            scope, re.I | re.S):
        explicit.append(m.group(2) + " " + _visible_text(m.group(3)))
    label = stock_label(" ".join(explicit))
    if label:
        return label

    # Main product container classes: trust only unavailable states.
    # A bare "instock" class is not proof here — Wiki prints it (and
    # Open Graph instock) on the en-arrivage RTX 4060 that prompted
    # this check; an explicit badge/stock text above is required to
    # confirm availability.
    for m in re.finditer(r"<(?:div|article|section)\b[^>]*"
                         r"class=[\"']([^\"']*\bproduct\b[^\"']*)[\"']",
                         scope, re.I):
        label = stock_label(m.group(1))
        if label and label != "En stock":
            return label

    # Visible-text fallback inside the scoped main product area only.
    return stock_label(_visible_text(scope))


def parse_sbs(page):
    """SBS PrestaShop theme: product-title h6 + price span in TND.

    Search pages prepend ~10 unrelated popup products and repeat each
    result (grid/list/popup); curation filters the noise and dedup by
    URL collapses repeats. Stock text is read from the block when the
    theme prints it (e.g. "En arrivage"); otherwise stock unknown.
    """
    out = []
    old_by_url = _old_prices_by_url(page, r'product-title"><a href="([^"]+)"><h6>')
    for m in re.finditer(
            r'product-title"><a href="([^"]+)"><h6>([^<]+)</h6></a></div>'
            r'(.*?)<span class="price">\s*([\d\s\u202f.,]+)(?:&nbsp;|\s)*(?:TND|DT)',
            page, re.S):
        out.append((m.group(2), m.group(1), m.group(4), stock_label(m.group(3)),
                    old_by_url.get(html.unescape(m.group(1)))))
    return out


# Mega PC: sitemap slug keywords per category (candidate selection only;
# name/price/stock always come from the product page JSON-LD offer).
MEGAPC_SLUGS = {
    "cpu": [r"ryzen-[57]-\d{4}", r"core-i[357]-\d{4,5}", r"processeur"],
    "motherboard": [r"\b[abhxz]\d{3}m?\b", r"carte-mere"],
    "ram": [r"bar+ette-memoire", r"memoire.*ddr[45]", r"ddr[45].*\d+gb", r"ram.*ddr[45]"],
    "gpu": [r"rtx-\d{4}", r"rx-\d{4}", r"carte-graphique"],
    "ssd": [r"ssd.*nvme", r"nvme.*ssd"],
    "psu": [r"alimentation.*\d{3}w", r"\d{3}w.*80", r"bloc-d-alimentation"],
    "case": [r"^boitier", r"boitier.*(atx|gamer|gaming|moyen-tour)"],
    "cooler": [r"refroidisseur.*(processeur|cpu)", r"ventirad", r"cpu-cooler", r"air-cooler"],
    "monitor": [r"ecran.*(gamer|gaming|ips|hz|pouces)", r"moniteur.*(gamer|gaming|ips)"],
}
MEGAPC_BAD_SLUG = re.compile(
    r"pc-gamer|pc-portable|build|bundle|pack|setup|portable|smartphone|"
    r"tablette|casque|clavier|souris|ecran|monitor", re.I)
MEGAPC_BAD_SLUG_MONITOR = re.compile(
    r"pc-gamer|pc-portable|build|bundle|pack|setup|portable|smartphone|"
    r"tablette|casque|clavier|souris|support|bras|televiseur|tv-", re.I)


def parse_megapc_product(page, url):
    """Read schema.org Product JSON-LD from a Mega PC product page."""
    for m in re.finditer(r'<script type="application/ld\+json">(.*?)</script>', page, re.S):
        try:
            data = json.loads(m.group(1))
        except ValueError:
            continue
        if data.get("@type") != "Product":
            continue
        offers = data.get("offers") or {}
        price = offers.get("price")
        name = data.get("name") or ""
        # Strip store suffix " -  MEGA PC | PC GAMER TUNISIE | ..."
        name = re.split(r"\s+-\s+MEGA PC\b", name)[0].strip()
        if not name or price is None:
            return None
        avail = str(offers.get("availability", "")).rsplit("/", 1)[-1]
        stock = ("En arrivage" if avail in ("PreOrder", "BackOrder")
                 else "Rupture de stock" if avail in ("OutOfStock", "SoldOut", "Discontinued")
                 else "En stock" if avail in ("InStock", "LimitedAvailability")
                 else None)
        # Embedded product JSON flags promos (enPromo) but publishes no
        # old price or dates; priceValidUntil is SEO boilerplate, ignored.
        promo = bool(re.search(r'"enPromo":true', page))
        return name, offers.get("url") or url, str(price), stock, promo
    return None


def scrape_megapc(max_per_cat=8):
    """Sitemap discovery + JSON-LD offers. Returns (raw, errors)."""
    raw, errors = [], []
    try:
        sitemap = fetch("https://megapc.tn/sitemap-0.xml", store="MegaPC",
                        max_bytes=MAX_SITEMAP_BYTES)
    except Exception as e:
        return raw, [f"sitemap: {e}"]
    urls = re.findall(r"<loc>(https://megapc\.tn/shop/product/[^<]+)</loc>", sitemap)
    for cat, patterns in MEGAPC_SLUGS.items():
        picked = []
        for url in urls:
            slug = url.rsplit("/", 1)[-1].lower()
            bad = MEGAPC_BAD_SLUG_MONITOR if cat == "monitor" else MEGAPC_BAD_SLUG
            if bad.search(slug):
                continue
            if any(re.search(pat, slug) for pat in patterns):
                picked.append(url)
            if len(picked) >= max_per_cat:
                break
        for url in picked:
            try:
                item = parse_megapc_product(fetch(url, store="MegaPC"), url)
                if item:
                    name, href, price_text, stock, promo_flag = item
                    price = parse_price(price_text)
                    # JSON-LD offers.url is store-controlled: only keep
                    # it if it stays on MegaPC's host, else use the
                    # sitemap URL we actually fetched.
                    if not valid_product_url(href, "MegaPC"):
                        href = url
                    if price is not None and price >= 20:
                        raw.append({"name": clean_name(html.unescape(name)),
                                    "url": href, "price": price, "store": "MegaPC",
                                    "category": cat, "stock_raw": stock,
                                    "promo_flag": promo_flag})
            except Exception as e:
                errors.append(f"{cat}/{url}: {e}")
            time.sleep(SLEEP_S)
    return raw, errors


def scrape_store(store):
    """Returns (raw_items, errors). Raw item: dict with name/url/price/store/category/stock_raw."""
    if store == "MegaPC":
        return scrape_megapc()
    raw, errors = [], []
    for cat, queries in QUERIES.items():
        for q in queries:
            url = STORES[store].format(q=urllib.parse.quote_plus(q))
            try:
                page = fetch(url, store=store)
                items = parse_wiki(page) if store == "Wiki" else \
                    parse_sbs(page) if store == "SBS" else parse_prestashop(page, store)
                # Dedup repeated listings (SBS repeats each result 3x and
                # prepends popup noise) before capping per query.
                seen_urls, unique = set(), []
                for item in items:
                    if item[1] not in seen_urls:
                        seen_urls.add(item[1])
                        unique.append(item)
                for name, href, price_text, stock, old_text in unique[:30]:
                    href = html.unescape(href)
                    if not valid_product_url(href, store):
                        continue  # off-allowlist link: drop the listing
                    price = parse_price(price_text)
                    if price is None or price < 20:
                        continue
                    old_price = parse_price(old_text) if old_text else None
                    raw.append({
                        "name": clean_name(html.unescape(name)),
                        "url": href,
                        "price": price,
                        "store": store,
                        "category": cat,
                        "stock_raw": stock,
                        "old_price": old_price if old_price and old_price > price else None,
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
BAD = re.compile(r"pc portable|pc de bureau|pc gamer|pc maxbox|pack upgrade|bundle|setup|mini pc|so-?dimm|pour nb|notebook|"
                 r"smartphone|tablette|webcam|casque|écouteur|souris|clavier|imprimante|"
                 r"haut parleur|chargeur|gloss|fond de teint|convertisseur|"
                 r"pâte thermique|pate thermique|refroidisseur pour pc portable|"
                 r"refroidisseur pc portable|support.*portable", re.I)
CPU = [  # pattern, modelKey, socket, tdp, cores, perf, igpu
    (r"5500GT", "ryzen5-5500gt", "AM4", 65, 6, 58, True),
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
GPU = [(r"4090", "rtx4090", 450, 100), (r"4080", "rtx4080", 320, 98),
       (r"5080", "rtx5080", 360, 99), (r"5070 Ti", "rtx5070ti", 300, 96),
       (r"4070 Ti SUPER", "rtx4070tis", 285, 96), (r"4070 Ti", "rtx4070ti", 285, 94),
       (r"4070 SUPER", "rtx4070s", 220, 95), (r"4070", "rtx4070", 200, 90),
       (r"5070", "rtx5070", 250, 94), (r"5060 Ti", "rtx5060ti", 180, 84),
       (r"RX ?7900", "rx7900", 315, 95), (r"RX ?7800", "rx7800xt", 263, 88),
       (r"RX ?7700", "rx7700xt", 245, 82), (r"RX ?6750|RX ?6700", "rx6700xt", 230, 72),
       (r"RX ?6650", "rx6650xt", 176, 62), (r"ARC B580", "arc-b580", 190, 60),
       (r"5060", "rtx5060", 145, 78), (r"5050", "rtx5050", 130, 62),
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
        name, cat = clean_name(r["name"]), r["category"]
        if BAD.search(name):
            continue
        stock_raw = r.get("stock_raw")
        if stock_raw != "En arrivage" and ARRIVAGE_RE.search(name):
            stock_raw = "En arrivage"  # some stores put it in the title
        p = {"name": name, "price": r["price"], "store": r["store"], "url": r["url"],
             "category": cat,
             "inStock": True if stock_raw == "En stock"
             else False if stock_raw else None}
        if stock_raw == "En arrivage":
            p["availability"] = "arrivage"  # excluded like out-of-stock
        if r.get("old_price") and r["old_price"] > r["price"]:
            p.update(oldPrice=r["old_price"], promo=True)
        elif r.get("promo_flag"):
            p["promo"] = True  # store-flagged, no old price published
        n = name.upper()
        if cat == "cpu":
            if not re.search(r"processeur|ryzen|core i[3579]", name, re.I):
                continue
            if re.search(r"pc gamer|pc de bureau|ordinateur", name, re.I):
                continue
            m = next((c for c in CPU if re.search(c[0], name, re.I)), None)
            if not m:
                continue
            tray = bool(re.search(r"\btray\b", name, re.I))
            boxed = bool(re.search(r"\bbox(ed)?\b|wraith|ventirad inclus|"
                                   r"refroidissement inclus|avec.*refroidissement", name, re.I))
            p.update(modelKey=m[1], socket=m[2], tdp=m[3], cores=m[4], perf=m[5],
                     igpu=m[6], tray=tray,
                     coolerIncluded=False if tray else True if boxed else None)
        elif cat == "motherboard":
            if not re.search(r"carte m|\b[ABHXZ]\d{3}M?\b", name, re.I):
                continue
            if re.search(r"pc gamer|ordinateur", name, re.I):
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
            if not re.search(r"bar+ette|mémoire|memoire|ram|ddr[45]", name, re.I):
                continue
            if re.search(r"pc gamer|ordinateur|carte m|intel core|ryzen|rtx|gtx", name, re.I):
                continue
            # Kit notation: 2x16Go, 2*8GB, (2x16), "kit 32Go (2x16)"...
            kit = re.search(r"(\d)\s*[x*]\s*(\d{1,2})\s*(?:Go|GB)", name, re.I)
            if kit and int(kit.group(1)) >= 2:
                sticks, each = int(kit.group(1)), int(kit.group(2))
                gb = sticks * each
            else:
                sticks = 1
                gb = 32 if re.search(r"32\s*(?:Go|GB)", name, re.I) else \
                    16 if re.search(r"16\s*(?:Go|GB)", name, re.I) else \
                    8 if re.search(r"8\s*(?:Go|GB)", name, re.I) else None
            if gb not in (8, 16, 32) or not re.search(r"DDR[45]", n):
                continue
            dual = sticks >= 2
            mhz = re.search(r"(\d{4})\s*(?:MHz|Mhz|MHZ)", name)
            speed = int(mhz.group(1)) if mhz else None
            p.update(modelKey=slugify(name), speedMHz=speed,
                     ramType="DDR5" if "DDR5" in n else "DDR4" if "DDR4" in n else None,
                     capacityGB=gb, sticks=sticks, dualChannel=dual,
                     perf={8: 30, 16: 55, 32: 85}[gb] + (8 if dual else 0)
                     - (12 if speed and speed < 3000 else 0))
        elif cat == "gpu":
            if not re.search(r"carte graphique|geforce|radeon|rtx|gtx|rx ?\d{4}", name, re.I):
                continue
            if re.search(r"pc gamer|pc game|game station|ordinateur|pc de bureau|unite centrale", name, re.I):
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
            if not re.search(r"alimentation|bloc.*\d{3}\s*w|psu|80\s*plus", name, re.I):
                continue
            w = re.search(r"(\d{3,4})\s*(W|Watts)", name, re.I)
            if not w or int(w.group(1)) < 500 or r["price"] < 90:
                continue
            p.update(modelKey=slugify(name), wattage=int(w.group(1)),
                     perf=min(80, int(w.group(1)) // 10))
        elif cat == "case":
            if not re.search(r"bo[iî]tier|case", name, re.I):
                continue
            if re.search(r"bo[iî]tier externe|disque", name, re.I):
                continue
            p.update(modelKey=slugify(name), perf=40,
                     formFactors=case_form_factors(name))
        elif cat == "cooler":
            if not re.search(r"refroidisseur|ventirad|cooler|watercooling|aio", name, re.I):
                continue
            if re.search(r"portable|laptop|bo[iî]tier|ventilateur de bo", name, re.I):
                continue
            sockets = []
            if re.search(r"AM4", n):
                sockets.append("AM4")
            if re.search(r"AM5", n):
                sockets.append("AM5")
            if re.search(r"LGA\s?1700|\b1700\b", n):
                sockets.append("LGA1700")
            # Many air coolers state Intel+AMD without socket numbers.
            if not sockets and re.search(r"intel.*amd|amd.*intel", name, re.I):
                sockets = ["AM4", "AM5", "LGA1700"]
            p.update(modelKey=slugify(name), perf=45, sockets=sockets,
                     coolerType="liquid" if re.search(r"water|liquid|aio|240|360", name, re.I)
                     else "air")
        elif cat == "monitor":
            # Specs come only from the listing title; no size = skipped,
            # never guessed. TVs, stands and portable panels are not
            # desktop monitors for a complete setup.
            if not re.search(r"ecran|écran|moniteur|monitor", name, re.I):
                continue
            if re.search(r"televiseur|téléviseur|\bTV\b|support|bras|portable|"
                         r"pc gamer|ordinateur|all.in.one", name, re.I):
                continue
            size_m = re.search(r"(\d{2}(?:[.,]\d)?)\s*(?:pouces?|inch|\"|″|'')", name, re.I) \
                or re.search(r"\b(21|22|24|25|27|28|32|34)\s*(?:FHD|QHD|UHD|IPS|VA|TN|OLED|Hz)", name, re.I)
            if not size_m:
                continue
            size = float(size_m.group(1).replace(",", "."))
            if not 19 <= size <= 40:
                continue
            hz_m = re.search(r"(\d{2,3})\s*Hz", name, re.I)
            hz = int(hz_m.group(1)) if hz_m else None
            if hz is not None and not 50 <= hz <= 500:
                hz = None
            res = ("4K" if re.search(r"4K|UHD|3840", name, re.I)
                   else "QHD" if re.search(r"QHD|1440|2K", name, re.I)
                   else "FHD" if re.search(r"FHD|1080|full ?hd", name, re.I) else None)
            panel = next((x for x in ("OLED", "IPS", "VA", "TN")
                          if re.search(rf"\b{x}\b", name, re.I)), None)
            # Perf: refresh first (gaming), then size/resolution/panel.
            perf = 30 + (25 if (hz or 0) >= 240 else 20 if (hz or 0) >= 165
                         else 15 if (hz or 0) >= 120 else 5 if hz else 0) \
                + (10 if res == "QHD" else 12 if res == "4K" else 0) \
                + (5 if size >= 27 else 0) + (5 if panel in ("IPS", "OLED") else 0)
            p.update(modelKey=slugify(name), perf=perf, sizeInches=size,
                     refreshHz=hz, resolution=res, panel=panel)
        out.append(p)
    # dedup same store+url, cap per category (cheapest first, max 2 per model+store)
    seen = {(p["store"], p["url"]): p for p in out}
    final = []
    for cat in ALL_CATEGORIES:
        items = sorted((p for p in seen.values() if p["category"] == cat),
                       key=lambda x: x["price"])
        kept, per_model = [], {}
        for p in items:
            core = re.sub(r"-(rgb|noir|black|blanc|white)", "", p["modelKey"]) \
                if cat == "case" else p["modelKey"]
            k = (core, p["store"])
            # Same store listing the same case/board twice (e.g. MSI MAG
            # FORGE M100R twice at Tunisianet) is one product, keep cheapest.
            limit = 1 if cat in ("case", "motherboard", "cooler") else 2
            if per_model.get(k, 0) >= limit:
                continue
            per_model[k] = per_model.get(k, 0) + 1
            kept.append(p)
            if len(kept) >= 80:
                break
        final += kept
    return final


def _subgroup(p):
    """Diversity key so caps never wipe out a whole platform (e.g. AM5/DDR5)."""
    cat = p["category"]
    if cat in ("cpu", "motherboard"):
        return (p.get("socket"), p.get("ramType"))
    if cat == "ram":
        return (p.get("ramType"), p.get("capacityGB"), p.get("sticks", 1))
    if cat == "cooler":
        return (tuple(p.get("sockets", [])),)
    if cat == "gpu":
        return (p.get("modelKey"),)
    if cat == "monitor":
        return (p.get("sizeInches"), bool((p.get("refreshHz") or 0) >= 120))
    if cat == "ssd":
        return (p.get("capacityGB"),)
    if cat == "psu":
        return (p.get("wattage"),)
    return (tuple(p.get("formFactors", [])),)


def cap_categories(products, cap=24):
    """Cap each category, round-robin across subgroups, cheapest first."""
    out = []
    for cat in ALL_CATEGORIES:
        groups = {}
        for p in sorted((x for x in products if x["category"] == cat),
                        key=lambda x: (bool(x.get("suspicious")), x["price"])):
            groups.setdefault((_subgroup(p), p["store"]), []).append(p)  # store diversity too
        kept = []
        while len(kept) < cap and any(groups.values()):
            for key in list(groups):
                if groups[key] and len(kept) < cap:
                    kept.append(groups[key].pop(0))
        out += kept
    return out


def validate(products):
    """Strict schema for untrusted store data. Returns error or None."""
    for p in products:
        for field in ("name", "price", "store", "url", "category", "modelKey"):
            if not p.get(field):
                return f"missing {field}: {p}"
        if not isinstance(p["name"], str) or len(p["name"]) > MAX_NAME_CHARS \
                or re.search(r"[\x00-\x1f\x7f]", p["name"]):
            return f"bad name: {p}"
        if p["store"] not in STORE_HOSTS:
            return f"unknown store: {p}"
        if not valid_product_url(p["url"], p["store"]):
            return f"url off {p['store']} host allowlist: {p}"
        if p["category"] not in ALL_CATEGORIES:
            return f"bad category: {p}"
        lo, hi = PRICE_BOUNDS[p["category"]]
        if not isinstance(p["price"], (int, float)) or isinstance(p["price"], bool) \
                or not math.isfinite(p["price"]) or not lo <= p["price"] <= hi:
            return f"price outside {p['category']} bounds {lo}-{hi}: {p}"
        if p.get("inStock") not in (True, False, None):
            return f"bad inStock: {p}"
        if p.get("availability") not in (None, "arrivage"):
            return f"bad availability: {p}"
        if p.get("availability") == "arrivage" and p.get("inStock") is not False:
            return f"arrivage must be inStock=false: {p}"
        if not isinstance(p["modelKey"], str) or len(p["modelKey"]) > 200:
            return f"bad modelKey: {p}"
    return None


def flag_suspicious(products):
    """Price-anomaly quarantine (mirror of engine.js flagSuspicious).

    Flags listings <50% of same-model median, below category floor, or
    dropped >40% since last check. Genuine promos (barred old price near
    the reference, <=50% off it) are exempt. Flagged listings stay in
    the data with a warning but the optimizer must not pick them.
    """
    from statistics import median
    by_model = {}
    for p in products:
        if p.get("inStock") is False or not p.get("price", 0) > 0:
            continue
        by_model.setdefault((p["category"], p["modelKey"]), []).append(p["price"])
    for p in products:
        if p.get("suspicious") or not p.get("price", 0) > 0:
            continue
        def promo_exempt(reference):
            old = p.get("oldPrice")
            return bool(old and old > p["price"] and p["price"] >= 0.5 * old
                        and (not reference or old >= 0.7 * reference))
        prices = by_model.get((p["category"], p["modelKey"]), [])
        med = median(prices) if len(prices) >= 3 else None
        floor = PRICE_FLOORS[p["category"]]
        if med and p["price"] < 0.5 * med and not promo_exempt(med):
            p["suspicious"] = True
            p["suspiciousReason"] = (
                f"unusually cheap — verify before purchase (listed "
                f"{round(p['price'])} DT vs ~{round(med)} DT median for this model)")
        elif p["price"] < floor and not promo_exempt(floor):
            p["suspicious"] = True
            p["suspiciousReason"] = (
                f"unusually cheap — verify before purchase (listed "
                f"{round(p['price'])} DT, below the plausible floor for a {p['category']})")
        elif p.get("prevPrice") and p["price"] < 0.6 * p["prevPrice"] \
                and not promo_exempt(p["prevPrice"]):
            p["suspicious"] = True
            p["suspiciousReason"] = (
                f"unusually cheap — verify before purchase (dropped from "
                f"{round(p['prevPrice'])} DT to {round(p['price'])} DT since our last check)")
    return products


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


PRESTASHOP_STORES = {"Spacenet", "Tunisianet", "SBS"}


def enrich_wiki_stock(products, cap=40, fetch_page=None, sleep=None):
    """Resolve unknown-stock Wiki listings from their product pages.

    One allowlisted, polite fetch per distinct URL, capped. Candidates
    are taken cheapest-first round-robin across categories so the cap
    cannot spend itself on one category while a GPU badge goes unseen.
    A failed fetch or undeclared badge leaves stock honestly unknown.
    Returns the number of product pages successfully fetched.
    """
    fetch_page = fetch_page or fetch
    sleep = sleep or time.sleep
    by_url = {}
    for p in products:
        if p.get("store") == "Wiki" and p.get("inStock") is None \
                and valid_product_url(p.get("url"), "Wiki"):
            by_url.setdefault(p["url"], []).append(p)
    by_cat = {}
    for url, group in by_url.items():
        by_cat.setdefault(group[0]["category"], []).append((url, group))
    for items in by_cat.values():
        items.sort(key=lambda item: min(p["price"] for p in item[1]))
    ordered = []
    while any(by_cat.values()):
        for cat in ALL_CATEGORIES:
            if by_cat.get(cat):
                ordered.append(by_cat[cat].pop(0))

    fetched = 0
    for url, group in ordered[:cap]:
        try:
            page = fetch_page(url, store="Wiki")
        except Exception:
            sleep(SLEEP_S)
            continue
        fetched += 1
        sleep(SLEEP_S)
        label = parse_wiki_product_stock(page)
        if not label:
            continue
        for p in group:
            if label == "En arrivage":
                p["inStock"] = False
                p["availability"] = "arrivage"
            elif label == "En stock":
                p["inStock"] = True
                p.pop("availability", None)
            else:  # Rupture de stock
                p["inStock"] = False
                p.pop("availability", None)
    return fetched


def enrich_promo_dates(products, today, cap=40):
    """One product-page fetch per PrestaShop promo item for from/to dates."""
    fetched = 0
    for p in products:
        if not p.get("promo") or p["store"] not in PRESTASHOP_STORES:
            continue
        if fetched >= cap:
            break
        try:
            start, end = parse_promo_dates(fetch(p["url"], store=p["store"]))
        except Exception:
            continue
        fetched += 1
        time.sleep(SLEEP_S)
        if start and start <= today:
            p["promoStart"] = start
        # Past end = not a live deal; far-future end (e.g. 2030-12-31) is
        # open-ended boilerplate, not a limited deal: publish neither.
        horizon = (datetime.date.fromisoformat(today)
                   + datetime.timedelta(days=366)).isoformat()
        if end and today <= end <= horizon:
            p["promoEnd"] = end
    return fetched


def stamp_history(products, existing, today):
    """firstSeen / priceChangedAt / prevPrice vs previous data file.

    Products already in the previous file keep its fetchedAt as their
    firstSeen seed (never backdated further). A price change stamps
    priceChangedAt=today and prevPrice; unchanged prices preserve the
    earlier change stamp so "price drop since <date>" survives scrapes.
    """
    prev = {(p["store"], p["url"]): p for p in existing.get("products", [])}
    seed = existing.get("fetchedAt") or today
    for p in products:
        old = prev.get((p["store"], p["url"]))
        if old is None:
            p["firstSeen"] = today
            continue
        p["firstSeen"] = old.get("firstSeen") or seed
        if old.get("price") != p["price"]:
            p["priceChangedAt"] = today
            p["prevPrice"] = old.get("price")
        elif old.get("priceChangedAt"):
            p["priceChangedAt"] = old["priceChangedAt"]
            if old.get("prevPrice") is not None:
                p["prevPrice"] = old["prevPrice"]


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
    for cat in ALL_CATEGORIES:
        if old_cats[cat] >= 5 and new_cats[cat] < max(2, old_cats[cat] * 0.4):
            print(f"WARNING: category {cat} collapsed {old_cats[cat]} -> {new_cats[cat]}; "
                  f"keeping previous {cat} products", file=sys.stderr)
            merged = [p for p in merged if p["category"] != cat] + \
                [p for p in existing["products"] if p["category"] == cat]
    for p in merged:  # kept-old data predates name caps; sanitize it too
        p["name"] = clean_name(p["name"])
    stamp_history(merged, existing, today)
    n_wiki_stock = enrich_wiki_stock(merged)
    print(f"Wiki stock enrichment: fetched {n_wiki_stock} product pages; "
          f"{sum(1 for p in merged if p['store'] == 'Wiki' and p.get('inStock') is None)} "
          f"Wiki listings still stock-unknown")
    flag_suspicious(merged)
    n_susp = sum(1 for p in merged if p.get("suspicious"))
    if n_susp:
        print(f"WARNING: {n_susp} suspicious-price listing(s) quarantined "
              f"from the optimizer", file=sys.stderr)
    merged = cap_categories(merged)
    n_dates = enrich_promo_dates(merged, today)
    print(f"Promo date enrichment: fetched {n_dates} product pages; "
          f"{sum(1 for p in merged if p.get('promo'))} promo products, "
          f"{sum(1 for p in merged if p.get('promoEnd'))} with published end date")

    err = validate(merged)
    if err:
        print(f"Validation failed, data left unchanged: {err}", file=sys.stderr)
        return 1

    merged.sort(key=lambda p: (ALL_CATEGORIES.index(p["category"]), p["price"]))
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
