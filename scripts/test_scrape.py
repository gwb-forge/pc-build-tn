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

raise SystemExit(1 if fails else 0)
