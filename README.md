# PC Build TN 🖥️

**Compatible PC builds with the cheapest listed prices across Tunisian stores.**

Tunisia has price comparators, but none of them check whether the parts actually
work together or balance a build for what you'll use it for. PC Build TN does both.

## Features

- **💰 Budget mode** — enter a budget in DT and a use case, get the best
  compatible build under that budget, with the cheapest store and link per part.
  If no honest build fits the budget, it says so and shows the cheapest
  possible build for that use case instead of faking one. A default build
  loads immediately; budget/use-case live in the URL for sharing
  (copy link / WhatsApp / downloadable build-summary image with the
  site name and price date on it).
- **🖥️ Complete-setup mode** (v3.4) — optional checkbox: a monitor is
  included inside the same budget (real scraped monitor listings only,
  specs parsed from the listing title, out-of-stock / en-arrivage /
  quarantined monitors excluded like any part). Purchasing options and
  single-store builds include the monitor too. Keyboard/mouse are not
  included. Share links carry `setup=1`. If no monitor data exists, the
  site says so instead of inventing a price.
- **🧩 Parts mode** — pick your own components (including an optional CPU
  cooler) and get plain-language compatibility verdicts: CPU socket vs
  motherboard, DDR4 vs DDR5, PSU wattage vs estimated draw (CPU + GPU +
  150 W headroom), form factor, cooler socket support, Tray-CPU cooler
  warning, single-channel RAM warning, and unknown-case-size warning.
  Shows the total with estimated delivery; for CPU/GPU/motherboard it also
  shows other stores' offers for the same model (RAM/SSD/PSU/case/cooler
  listings are not model-matched, so no such claim is made for them).
- **🧾 Purchasing options** — budget mode compares the cheapest split
  across stores against the cheapest complete single-store build per store,
  each with parts total + estimated delivery + grand total, and says
  honestly when a store cannot complete the build within budget (and why).
  Delivery estimates: Tunisianet and Spacenet publish free delivery from
  300 DT (8/7 DT below), Wiki publishes ~7 DT for small items; SBS and
  Mega PC fees are unverified and estimated at 8 DT. Confirm with the store.
- **RAM kits + coolers** — RAM is modelled as kits: 2-stick dual-channel
  kits are parsed (2x8, 2x16…), labelled, and preferred by the optimizer
  for gaming/editing/coding; single sticks are labelled single-channel
  and warned about. When no kit is in stock, the optimizer can also
  price dual-channel as **2× identical sticks** (same SKU, same store,
  flagged "buy 2", total/delivery math uses both sticks) — real kits
  stay preferred when available. CPU coolers are a real category: a Tray
  CPU build must include the cheapest compatible cooler in its total,
  boxed CPUs note the included stock cooler.
- **🔎 Purchase-confidence breakdown** — every build result states what
  is verified vs estimated: component prices (listings + fetch date),
  stock (X of N confirmed / unknown / out-of-stock excluded), delivery
  per store (published rule vs estimate), and the final checkout total
  labelled *not confirmed* until the store confirms it. The footer shows
  the site version, price fetch date, and per-store update dates, so a
  stale cache is distinguishable from a stale deploy.
- **🏷️ Limited deals with dates** — when a store marks a promo, the part
  card says so: "Promo -12% (was 1 799 DT) · from 2026-12-01 to
  2026-12-31" when the store publishes the dates (PrestaShop product
  pages embed them; Spacenet/Tunisianet/SBS/Wiki publish barred old
  prices, Mega PC only an `enPromo` flag). Most promos publish **no end
  date** — then the badge says exactly that instead of inventing one.
  Independently, the daily scrape tracks each listing's first-seen date
  and price changes, so a tracked drop reads "Price drop -9% since
  <date> (was X DT in our previous check)". The confidence breakdown
  lists deals in the build and when its parts were first seen.
- **Use-case balance** — the same budget builds different PCs:
  - 🎮 **Gaming**: GPU first, then CPU, 16 GB RAM, fast NVMe
  - 🎬 **Video editing**: CPU cores + 32 GB RAM + large fast storage, GPU second
  - 💻 **Coding**: CPU + 32 GB RAM + fast NVMe, integrated graphics acceptable
  - 🏢 **Office / general**: lowest total cost, SSD over HDD, 16 GB RAM

  The UI explains why the budget was split that way.
- **Honest stock labels** — every part is labelled *confirmed in stock*,
  *stock unknown*, *out of stock (excluded)*, or *en arrivage — not yet
  available (excluded)*. Out-of-stock and en-arrivage / précommande /
  backorder listings are excluded from the optimizer and from
  "cheapest listed" (v3.3.1: arrivage used to fall through to
  "stock unknown", which counted as available — a group commenter
  caught it; v3.3.2: Wiki sometimes prints "En Arrivage" only as a
  badge on the product page, not in search results — the same
  commenter caught an RTX 4060 slipping through that way, so
  unknown-stock Wiki listings now get a product-page badge check). This matters:
  stores list e.g. 16 GB DDR4 at 99 DT out of stock vs ~399 DT available.
  But most listings don't declare stock at all, so "cheapest listed" is the
  honest claim — confirm before buying.

## Data & daily auto-update

Prices come from real Tunisian stores: **Tunisianet**, **Spacenet**, **Wiki**,
**SBS Informatique** (search pages), and **Mega PC** (public sitemap for
discovery + each product page's JSON-LD offer, since its search/category
pages are client-rendered). Every price, name, URL, and stock flag comes
from a fetched page. Stock status is declared by Wiki and Mega PC (with a
few listings carrying no stock markup); Spacenet/Tunisianet/SBS listings
are mostly "stock unknown", except stock text printed in the search
block (e.g. "En arrivage") is now read and excluded. Wiki listings whose
search block declares no stock get one extra product-page fetch (capped
at 40, allowlisted host, polite delay) to read the main product's
availability badge — scoped before related products so another item's
badge cannot leak in; if the page declares nothing, stock stays
honestly unknown. Specs (socket, RAM type, TDP, cores) and the
performance index are derived from lookup tables in `scripts/scrape.py`
keyed by model name — a CPU/GPU model that isn't in the table is skipped,
never assigned invented specs. MyTek and Skymil (skymil-shop.com) are not
scraped: both answer scraping with HTTP 403, and we don't fight bot walls.

The library updates itself: a GitHub Actions workflow
(`.github/workflows/update-prices.yml`) runs the scraper daily at 06:00 Tunis
time, commits `data/products.json` / `data/products.js` only if prices changed,
and Netlify redeploys automatically. As a bonus, every price change is a commit,
so price history comes for free.

The scraper (`scripts/scrape.py`, Python standard library only) is built to be
safe unattended:

- Polite + honest: `PCBuildTNBot/3.3.2 (+https://pc-build-tn.netlify.app/)`
  user agent (all 5 stores answer it with HTTP 200, verified 2026-12-18),
  1 s between requests, timeouts, max 2 retries, capped response sizes
- Per-store merge: a store's data is replaced only if that store scraped
  successfully with a sane product count; failed stores keep their last good data
- If every store fails, it exits non-zero and changes nothing
- Products are validated before writing; writes are atomic

## Security

Store listings are treated as untrusted claims, not facts (v3.3 hardening
after a 5-agent audit + simulated attacks):

- **Link allowlist** — product links must be `https` on the exact host of
  the named store (e.g. Wiki listings must link to `wiki.tn`), enforced
  in the scraper before writing data and again in the browser before
  rendering; anything else (`javascript:`, phishing lookalike,
  protocol-relative, credentials, odd ports) is dropped or rendered
  non-clickable. The scraper also validates redirect hops and final
  URLs before fetching product pages.
- **Price-anomaly quarantine** — a listing priced under 50% of its
  model's cross-store median, below a plausible category floor, or
  dropped >40% since the previous check is flagged "unusually cheap —
  verify before purchase", excluded from the optimizer and same-model
  alternatives, and labelled in parts mode. Genuine promos with a barred
  old price near the reference are not quarantined for being discounted.
- **Escaping + CSP** — store strings are HTML-escaped before rendering,
  and Netlify serves a strict Content-Security-Policy
  (`default-src 'none'; script-src 'self'; … frame-ancestors 'none'`)
  plus `nosniff`, referrer and permissions policies as a backstop.
- **Share-link params** — budget is clamped to a finite 0–50,000 DT and
  the use case is allowlisted by own key (`__proto__` etc. rejected).
- **Pipeline** — GitHub Actions are pinned to commit SHAs, the write
  token is not persisted during scraping (`persist-credentials: false`,
  token passed only to the push step), job permissions are
  `contents: write` only, 30-minute timeout, and the workflow must
  never gain a `pull_request` trigger. Scraper responses are size-capped
  (3 MB pages / 10 MB sitemap, decompression capped), names are
  control-stripped and capped at 200 chars, and validation enforces
  strict types and per-category price bounds.
- **Robots honesty** — checked 2026-12-18: Tunisianet's robots.txt
  allows our search path and Mega PC's intent is `Allow: /`, but
  Spacenet, SBS and Wiki disallow their search endpoints. Switching
  those three to category/sitemap product-page scraping would mean far
  more requests per day, so for now the scraper uses search pages once
  daily at low volume with an honest bot user agent and contact URL,
  and never bypasses paywalls or logins (none are involved). Asking
  those stores for permission or a product feed is the proper fix and
  is on the roadmap; if a store asks us to stop, we stop.

Malicious-fixture tests (javascript:/wrong-host URLs, script-tag names,
poisoned 25 DT GPU, `__proto__` use case, huge budget, oversized names)
run in both test suites.

## Run locally

Open `index.html` in a browser — it works from `file://`, no build step,
no server, no dependencies.

Refresh prices manually:

```bash
python3 scripts/scrape.py
```

Run the tests (smoke builds plus assertions: budgets respected, minimum
budgets, incompatible combos flagged, XSS escaping, same-model matching,
RTX 3050 6 GB/8 GB split, Tunisian price parsing, dual-channel preference,
2× identical-stick pricing, purchase-confidence breakdown,
Tray total includes cooler, delivery math, single-store options,
limited-deal badges; exits non-zero on failure):

```bash
node scripts/test.js
python3 scripts/test_scrape.py   # deal dates, history, security fixtures
```

## Tech

Vanilla HTML/CSS/JavaScript for the site, Python (stdlib only) for the scraper,
GitHub Actions for the daily update, Netlify for hosting. Roadmap: PWA with
install + offline prices, then price-drop and stock alerts.

## Honest limits

- Stock status is declared mostly by Wiki, with a few Wiki listings also
  unknown; Spacenet/Tunisianet listings show "stock unknown" and are treated
  as available — always confirm on the store page.
- Same-model price comparison only covers CPU, GPU (incl. VRAM variant), and
  motherboard.
- Dual-channel kits are only as available as the stores list them: at
  scrape time most 2-stick kits were out of stock, so builds fall back
  to 2× identical sticks (flagged "buy 2") or, if even that doesn't fit,
  a single stick with a warning.
- Cooler socket support is parsed from listing titles; many listings don't
  state it, so those coolers carry an "unknown — confirm fit" warning.
- Delivery in purchasing options is an estimate (see above), not a quote;
  SBS/Mega PC fees are unverified.
- Prices are a daily snapshot; Tunisian component prices (RAM/SSD especially)
  move fast.
- Deal dates are only as published: no store puts a promo end date on its
  search pages, and many PrestaShop promos are open-ended (`to` unset), so
  "no end date published" is common and honest. Tracked price drops only
  go back to when our daily checks first saw the listing.
- The performance index is derived from lookup tables in the scraper
  (per model class for CPU/GPU, per capacity for RAM/SSD), not benchmarks.
- Windows licence, keyboard/mouse, PSU quality, and GPU length clearance
  are not covered yet. Monitor specs come from listing titles only.

## License

MIT — see [LICENSE](LICENSE).
