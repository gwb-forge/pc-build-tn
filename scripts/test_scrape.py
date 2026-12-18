#!/usr/bin/env python3
"""Offline assertions for deal-date parsing/history in scrape.py."""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location(
    "sc", pathlib.Path(__file__).with_name("scrape.py"))
sc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sc)

fails = []
def check(cond, msg):
    print(("  ok - " if cond else "  FAIL - ") + msg)
    if not cond:
        fails.append(msg)

# Wiki sale block: del=old, ins=current (regression: old parser took del)
wiki = ('<li class="product instock"><a href="https://wiki.tn/gpu-x/">'
        '<span class="badge onsale">-8%</span></a>'
        '<h2 class="woocommerce-loop-product__title">Carte Graphique RTX 4060</h2>'
        '<span class="price"><del aria-hidden="true"><span class="woocommerce-Price-amount amount">'
        '<bdi>1 799,00<span>TND</span></bdi></span></del> '
        '<ins aria-hidden="true"><span class="woocommerce-Price-amount amount">'
        '<bdi>1 650,00<span>TND</span></bdi></span></ins></span></li>')
items = sc.parse_wiki(wiki)
check(len(items) == 1 and sc.parse_price(items[0][2]) == 1650
      and sc.parse_price(items[0][4]) == 1799,
      f"wiki sale: current=ins 1650, old=del 1799 ({items})")

# PrestaShop search block old price (Spacenet layout: regular before price)
space = ('<h2 class="product_name" ><a href="https://spacenet.tn/gpu/1-rtx.html">RTX</a></h2>'
         '<div class="product-price-and-shipping"><span class="regular-price">1 299,000 DT</span> '
         '<span class="discount-amount">-200,000 DT</span> <span class="price">1 099,000 DT</span></div>'
         '<h2 class="product_name" ><a href="https://spacenet.tn/gpu/2-rx.html">RX</a></h2>'
         '<div><span class="price">899,000 DT</span></div>')
items = sc.parse_prestashop(space, "Spacenet")
check(len(items) == 2 and sc.parse_price(items[0][4]) == 1299 and items[1][4] is None,
      f"prestashop regular-price mapped to right product only ({items})")

# specific_prices dates, incl. unbounded end
page = ('&quot;specific_prices&quot;:{&quot;reduction&quot;:&quot;200&quot;,'
        '&quot;from&quot;:&quot;2026-12-01 00:00:00&quot;,'
        '&quot;to&quot;:&quot;2026-12-31 00:00:00&quot;}')
# real pages embed raw JSON inside an HTML-escaped data attribute
raw = '"specific_prices":{"reduction":"200","from":"2026-12-01 00:00:00","to":"2026-12-31 00:00:00"}'
check(sc.parse_promo_dates(raw) == ("2026-12-01", "2026-12-31"), "promo from/to parsed")
raw2 = '"specific_prices":{"from":"2026-06-30 00:00:00","to":"0000-00-00 00:00:00"}'
check(sc.parse_promo_dates(raw2) == ("2026-06-30", None), "unbounded end -> None, never invented")
check(sc.parse_promo_dates("<html>no dates</html>") == (None, None), "no specific price -> no dates")

# History stamping: seed, drop, preservation
existing = {"fetchedAt": "2026-12-17", "products": [
    {"store": "Wiki", "url": "u1", "price": 1000},
    {"store": "Wiki", "url": "u2", "price": 500, "firstSeen": "2026-12-01",
     "priceChangedAt": "2026-12-10", "prevPrice": 600}]}
products = [{"store": "Wiki", "url": "u1", "price": 900},
            {"store": "Wiki", "url": "u2", "price": 500},
            {"store": "SBS", "url": "u3", "price": 100}]
sc.stamp_history(products, existing, "2026-12-18")
check(products[0]["firstSeen"] == "2026-12-17"
      and products[0]["priceChangedAt"] == "2026-12-18"
      and products[0]["prevPrice"] == 1000, "drop stamped, firstSeen seeded from previous fetch")
check(products[1]["firstSeen"] == "2026-12-01"
      and products[1]["priceChangedAt"] == "2026-12-10"
      and products[1]["prevPrice"] == 600, "unchanged price preserves earlier drop stamp")
check(products[2]["firstSeen"] == "2026-12-18" and "priceChangedAt" not in products[2],
      "new product firstSeen=today, no fake drop")


# --- v3.3 security hardening: malicious fixtures ---
for bad in ["javascript:alert(1)", "data:text/html,x", "//evil.tn/x",
            "https://tunisianet.com.tn.evil.tn/x", "https://evil.tn/x",
            "http://spacenet.tn/x", "https://user:pass@spacenet.tn/x",
            "https://spacenet.tn:8443/x", " https://spacenet.tn/x", "", None]:
    check(not sc.valid_product_url(bad, "Spacenet"), f"valid_product_url rejects {bad!r}")
check(sc.valid_product_url("https://spacenet.tn/gpu/1.html", "Spacenet"),
      "valid_product_url allows real store URL")
check(not sc.valid_product_url("https://spacenet.tn/x", "Wiki"),
      "valid_product_url rejects other store host")
check(len(sc.clean_name("x" * 500)) == 200, "oversized name capped at 200 chars")
check("\x00" not in sc.clean_name("a\x00b\x1fc"), "control chars stripped from name")
check(sc.UA.startswith("PCBuildTNBot/"), f"honest bot UA ({sc.UA})")

def prod(**kw):
    base = {"name": "Carte Graphique RTX 4060", "price": 1149, "store": "Wiki",
            "url": "https://wiki.tn/gpu-x/", "category": "gpu",
            "modelKey": "rtx4060", "inStock": True}
    return {**base, **kw}
check(sc.validate([prod()]) is None, "validate accepts a clean product")
check(sc.validate([prod(url="javascript:alert(1)")]) is not None,
      "validate rejects javascript: URL")
check(sc.validate([prod(url="https://evil.tn/x")]) is not None,
      "validate rejects wrong-host URL")
check(sc.validate([prod(name="x" * 201)]) is not None, "validate rejects oversized name")
check(sc.validate([prod(price=float("inf"))]) is not None, "validate rejects infinite price")
check(sc.validate([prod(price=99999)]) is not None, "validate rejects absurd price")
check(sc.validate([prod(inStock="yes")]) is not None, "validate rejects non-bool stock")
check(sc.validate([prod(store="EvilStore")]) is not None, "validate rejects unknown store")

poison = prod(price=25)
items = [prod(price=1149), prod(price=1200, url="https://wiki.tn/a/"),
         prod(price=1300, url="https://wiki.tn/b/"), poison]
sc.flag_suspicious(items)
check(poison.get("suspicious") is True,
      f"poisoned 25 DT GPU quarantined ({poison.get('suspiciousReason')})")
promo = prod(price=800, oldPrice=1150, promo=True, url="https://wiki.tn/c/")
sc.flag_suspicious([prod(price=1149), prod(price=1200, url="https://wiki.tn/a/"),
                    prod(price=1300, url="https://wiki.tn/b/"), promo])
check(not promo.get("suspicious"), "genuine promo not quarantined")
drop = prod(category="cpu", modelKey="ryzen5-5600", price=200, prevPrice=400,
            name="Processeur Ryzen 5 5600", url="https://wiki.tn/cpu/")
sc.flag_suspicious([drop])
check(drop.get("suspicious") is True, ">40% drop quarantined in scraper")
try:
    sc.fetch("https://evil.tn/x", store="Wiki")
    check(False, "fetch refuses off-allowlist URL before requesting")
except ValueError:
    check(True, "fetch refuses off-allowlist URL before requesting")

# En arrivage / preorder / backorder: excluded like out-of-stock (v3.3.1)
for txt, want in [("En arrivage", "En arrivage"), ("Précommande", "En arrivage"),
                  ("sur commande", "En arrivage"), ("available-on-backorder", "En arrivage"),
                  ("Rupture de stock", "Rupture de stock"), ("En stock", "En stock"),
                  ("stock_availability", None), ("", None)]:
    check(sc.stock_label(txt) == want, f"stock_label({txt!r}) == {want!r}")
check(sc.stock_label("instock available-on-backorder") == "En arrivage",
      "arrivage wins over WooCommerce instock class")

# Tunisianet block with En arrivage before the price
tun = ('<a href="https://www.tunisianet.com.tn/gpu/1-rtx.html" '
       'title="Carte Graphique RTX 4060 8Go">x</a>'
       '<span class="stock">En arrivage</span>'
       '<span itemprop="price" class="price">1 149,000 DT</span>')
items = sc.parse_prestashop(tun, "Tunisianet")
check(len(items) == 1 and items[0][3] == "En arrivage",
      f"tunisianet en arrivage captured ({items})")

# Spacenet block: stock text between title and price
space2 = ('<h2 class="product_name" ><a href="https://spacenet.tn/gpu/3-rtx.html">RTX</a></h2>'
          '<div class="availability">En arrivage</div>'
          '<div><span class="price">1 099,000 DT</span></div>')
items = sc.parse_prestashop(space2, "Spacenet")
check(len(items) == 1 and items[0][3] == "En arrivage",
      f"spacenet en arrivage captured ({items})")

# SBS block with précommande
sbs = ('<div class="product-title"><a href="https://www.sbsinformatique.com/gpu-1">'
       '<h6>Carte Graphique RTX 4060</h6></a></div>'
       '<div>Précommande</div><span class="price">1 199,000 TND</span>')
items = sc.parse_sbs(sbs)
check(len(items) == 1 and items[0][3] == "En arrivage",
      f"sbs precommande captured ({items})")

# Wiki: backorder class + instock class together
wiki2 = ('<li class="product instock available-on-backorder">'
         '<a href="https://wiki.tn/gpu-y/"></a>'
         '<h2 class="woocommerce-loop-product__title">Carte Graphique RTX 4060</h2>'
         '<span class="price"><span class="woocommerce-Price-amount amount">'
         '<bdi>1 149,00<span>TND</span></bdi></span></span></li>')
items = sc.parse_wiki(wiki2)
check(len(items) == 1 and items[0][3] == "En arrivage",
      f"wiki backorder captured ({items})")

# MegaPC JSON-LD schema availability variants
def megapc(avail):
    return ('<script type="application/ld+json">{"@type":"Product",'
            '"name":"RTX 4060 - MEGA PC","offers":{"price":1149,'
            f'"availability":"https://schema.org/{avail}",'
            '"url":"https://megapc.tn/gpu-1"}}</script>')
for avail, want in [("PreOrder", "En arrivage"), ("BackOrder", "En arrivage"),
                    ("InStock", "En stock"), ("OutOfStock", "Rupture de stock"),
                    ("SoldOut", "Rupture de stock")]:
    got = sc.parse_megapc_product(megapc(avail), "https://megapc.tn/gpu-1")
    check(got is not None and got[3] == want, f"megapc {avail} -> {want} ({got})")

# Curation: arrivage -> inStock False + availability flag; title-only too
raw = [{"name": "Carte Graphique MSI RTX 4060 Ventus 8Go", "price": 1149,
        "store": "Wiki", "url": "https://wiki.tn/gpu-y/", "category": "gpu",
        "stock_raw": "En arrivage"},
       {"name": "Carte Graphique MSI RTX 4060 Ventus 8Go - En arrivage",
        "price": 1149, "store": "Wiki", "url": "https://wiki.tn/gpu-z/",
        "category": "gpu", "stock_raw": None}]
cur = sc.curate(raw)
check(len(cur) == 2 and all(p["inStock"] is False
      and p.get("availability") == "arrivage" for p in cur),
      f"curate marks arrivage unavailable ({cur})")
check(sc.validate([dict(prod(), inStock=False, availability="arrivage")]) is None,
      "validate accepts arrivage + inStock=false")
check(sc.validate([dict(prod(), inStock=True, availability="arrivage")]) is not None,
      "validate rejects arrivage + inStock=true")

raise SystemExit(1 if fails else 0)
