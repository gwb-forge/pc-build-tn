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
  (copy link / WhatsApp).
- **🧩 Parts mode** — pick your own components and get plain-language
  compatibility verdicts: CPU socket vs motherboard, DDR4 vs DDR5,
  PSU wattage vs estimated draw (CPU + GPU + 150 W headroom), form factor,
  Tray-CPU cooler warning, and unknown-case-size warning. Shows the total;
  for CPU/GPU/motherboard it also shows other stores' offers for the same
  model (RAM/SSD/PSU/case listings are not model-matched, so no such claim
  is made for them).
- **Use-case balance** — the same budget builds different PCs:
  - 🎮 **Gaming**: GPU first, then CPU, 16 GB RAM, fast NVMe
  - 🎬 **Video editing**: CPU cores + 32 GB RAM + large fast storage, GPU second
  - 💻 **Coding**: CPU + 32 GB RAM + fast NVMe, integrated graphics acceptable
  - 🏢 **Office / general**: lowest total cost, SSD over HDD, 16 GB RAM

  The UI explains why the budget was split that way.
- **Honest stock labels** — every part is labelled *confirmed in stock*,
  *stock unknown*, or *out of stock (excluded)*. Out-of-stock listings are
  excluded from the optimizer and from "cheapest listed". This matters:
  stores list e.g. 16 GB DDR4 at 99 DT out of stock vs ~399 DT available.
  But most listings don't declare stock at all, so "cheapest listed" is the
  honest claim — confirm before buying.

## Data & daily auto-update

Prices come from real Tunisian store search pages: **Tunisianet**, **Spacenet**,
and **Wiki**. Every price, name, URL, and stock flag comes from a fetched page.
Stock status is declared mostly by Wiki (and even there a few listings carry
no stock markup); Spacenet/Tunisianet listings are "stock unknown". Specs
(socket, RAM type, TDP, cores) and the performance index are derived from
lookup tables in `scripts/scrape.py` keyed by model name — a CPU/GPU model
that isn't in the table is skipped, never assigned invented specs. MyTek is
not scraped: it answers scraping with HTTP 403, so it is absent from the
store list.

The library updates itself: a GitHub Actions workflow
(`.github/workflows/update-prices.yml`) runs the scraper daily at 06:00 Tunis
time, commits `data/products.json` / `data/products.js` only if prices changed,
and Netlify redeploys automatically. As a bonus, every price change is a commit,
so price history comes for free.

The scraper (`scripts/scrape.py`, Python standard library only) is built to be
safe unattended:

- Polite: normal user agent, 1 s between requests, timeouts, max 2 retries
- Per-store merge: a store's data is replaced only if that store scraped
  successfully with a sane product count; failed stores keep their last good data
- If every store fails, it exits non-zero and changes nothing
- Products are validated before writing; writes are atomic

## Run locally

Open `index.html` in a browser — it works from `file://`, no build step,
no server, no dependencies.

Refresh prices manually:

```bash
python3 scripts/scrape.py
```

Run the tests (smoke builds plus assertions: budgets respected, minimum
budgets, incompatible combos flagged, XSS escaping, same-model matching,
RTX 3050 6 GB/8 GB split, Tunisian price parsing; exits non-zero on failure):

```bash
node scripts/test.js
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
  motherboard. RAM is modelled as single listings (no dual-channel kit logic
  yet) and there is no cooler category — Tray CPUs are flagged instead.
- Delivery fees are not included; cheapest-per-part may span several stores
  (the UI warns about this).
- Prices are a daily snapshot; Tunisian component prices (RAM/SSD especially)
  move fast.
- The performance index is derived from lookup tables in the scraper
  (per model class for CPU/GPU, per capacity for RAM/SSD), not benchmarks.
- Cooler, monitor, Windows licence, PSU quality, and GPU length clearance
  are not covered yet.

## License

MIT — see [LICENSE](LICENSE).
