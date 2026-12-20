// PC Build TN tests: smoke builds + real assertions (exit non-zero on failure).
const { execFileSync } = require("child_process");
const E = require("../engine.js");
const D = require("../data/products.json");
const P = D.products;
let failures = 0;
function assert(cond, label) {
  if (cond) console.log("  ok -", label);
  else { failures++; console.error("  FAIL -", label); }
}
function show(label, r) {
  if (!r) { console.log(label, "NO BUILD"); return; }
  console.log(`\n${label} total=${r.total}DT score=${r.score ?? "-"}`);
  for (const c of E.CATEGORIES) {
    const p = r.build[c];
    console.log(`  ${c}: ${p ? p.name + " — " + p.price + "DT @ " + p.store + " stock=" + p.inStock : "integrated graphics"}`);
  }
}
for (const b of [1500, 2500, 4000]) show(`gaming ${b}`, E.bestBuild(P, b, "gaming"));
show("office 1500", E.bestBuild(P, 1500, "office"));
for (const u of ["gaming", "editing", "coding", "office"]) show(`${u} 3000`, E.bestBuild(P, 3000, u));

console.log("\nAssertions:");
// Budgets respected + minimum-budget path
assert(E.bestBuild(P, 1500, "gaming") === null, "gaming 1500 has no build");
const minGaming = E.cheapestBuild(P, "gaming");
assert(minGaming && minGaming.total > 1500, `cheapest gaming build ${minGaming?.total}DT > 1500`);
assert(E.bestBuild(P, minGaming.total, "gaming") !== null, "build fits at exactly the minimum");
for (const [b, u] of [[2500, "gaming"], [4000, "gaming"], [3000, "editing"], [3000, "coding"], [3000, "office"]]) {
  const r = E.bestBuild(P, b, u);
  assert(r && r.total <= b, `${u} ${b} total ${r?.total} <= budget`);
  assert(r && E.isCompatible(r.build), `${u} ${b} build is compatible`);
  assert(r && Object.values(r.build).every((p) => !p || p.inStock !== false),
    `${u} ${b} uses no out-of-stock parts`);
}
// Incompatible combos flagged
const cpu = P.find((p) => p.modelKey === "ryzen5-5600");
const mbAM5 = P.find((p) => p.category === "motherboard" && p.socket === "AM5");
const ramDDR4 = P.find((p) => p.category === "ram" && p.ramType === "DDR4" && p.inStock !== false);
const issues = E.checkCompatibility({ cpu, motherboard: mbAM5, ram: ramDDR4 });
assert(issues.some((i) => i.level === "error" && /socket/i.test(i.message)), "AM4 CPU + AM5 board = socket error");
assert(issues.some((i) => i.level === "error" && /DDR4/.test(i.message)), "DDR4 RAM + DDR5 board = RAM error");
const nr400 = P.find((p) => /NR400/.test(p.name));
const atxBoard = P.find((p) => p.category === "motherboard" && p.formFactor === "ATX");
if (nr400) assert(nr400.formFactors.join() === "mATX", "NR400 is mATX only");
else console.log("  info - NR400 not in current dataset (capped out)");
assert(E.checkCompatibility({ motherboard: atxBoard,
  case: { name: "mATX-only case", category: "case", price: 1, formFactors: ["mATX"] } })
  .some((i) => i.level === "error"), "ATX board + mATX-only case = form factor error");
const unknownCase = P.find((p) => p.category === "case" && (!p.formFactors || !p.formFactors.length));
const unknownIssues = E.checkCompatibility({ motherboard: atxBoard, case: unknownCase || { formFactors: [] } });
assert(unknownIssues.some((i) => i.level === "warn" && /case size unknown/i.test(i.message)),
  "unknown case size warns instead of claiming compatible");
assert(!unknownIssues.some((i) => i.level === "error"),
  "unknown case formFactors [] is warning-only, no false 'case only fits .' error");
// Tray warning
const tray = P.find((p) => p.category === "cpu" && /tray/i.test(p.name));
assert(tray && E.checkCompatibility({ cpu: tray })
  .some((i) => i.level === "warn" && /no cooler/i.test(i.message)), "Tray CPU cooler warning");
// XSS escaping + short names
assert(E.esc('<img src=x onerror="a">') === "&lt;img src=x onerror=&quot;a&quot;&gt;", "esc() neutralizes HTML");
assert(!/[<>]/.test(E.esc("a<b>c&d")), "esc() leaves no raw angle brackets");
assert(E.shortName("Processeur AMD Ryzen 5 5600 / Tray") === "AMD Ryzen 5 5600 / Tray", "shortName strips prefix");
// Model-key matching
const h610 = P.filter((p) => p.category === "motherboard" && /H610M-E/.test(p.name) && p.ramType === "DDR4");
assert(h610.length >= 2 && new Set(h610.map((p) => p.modelKey)).size === 1,
  `same H610M-E DDR4 board cross-matches (${h610.map((p) => p.store).join("/")})`);
assert(E.alternativesFor(P, h610[0]).length >= 1, "motherboard alternative offer found");
for (const cat of ["ram", "ssd", "psu", "case"]) {
  const part = P.find((p) => p.category === cat);
  assert(E.cheapestFor(P, part) === part && E.alternativesFor(P, part).length === 0,
    `${cat} never class-matches a different model as same`);
}
// RTX 3050 split + fake SKU gone
const g6 = P.filter((p) => p.modelKey === "rtx3050-6gb");
const g8 = P.filter((p) => p.modelKey === "rtx3050-8gb");
assert(g6.length > 0 && g6.every((p) => p.tdp === 70 && p.perf < 42), "RTX 3050 6GB: 70W, lower perf");
assert(g8.length > 0 && g8.every((p) => p.tdp === 130 && p.perf === 42), "RTX 3050 8GB: 130W, perf 42");
assert(!P.some((p) => /7500X3D/.test(p.name)), "fake 7500X3D SKU absent");
// Same-store duplicate gone
const m100r = P.filter((p) => /MAG FORGE M100R/.test(p.name) && p.store === "Tunisianet");
assert(m100r.length <= 1, "MSI MAG FORGE M100R never duplicated at Tunisianet (may cap out)");
// parse_price (Python) formats
const py = execFileSync("python3", ["-c", `
import sys; sys.path.insert(0, "scripts")
from scrape import parse_price
cases = {"1.499":1499,"1.499,000":1499,"1 499,000 DT":1499,"1499.000":1499,
         "699.000":699,"289,500":289.5,"319":319,"1.499.500":1499.5,"1.499.000":1499}
bad = {k:(parse_price(k),v) for k,v in cases.items() if parse_price(k)!=v}
print("BAD",bad) if bad else print("ALL OK")
`], { cwd: __dirname + "/..", encoding: "utf8" });
assert(py.includes("ALL OK"), "parse_price handles Tunisian formats " + py.trim());

// --- Phase B: RAM kits, cooler, delivery, single-store ---
const kitRam = P.filter((p) => p.category === "ram" && (p.dualChannel || (p.sticks || 1) >= 2));
assert(P.filter((p) => p.category === "ram").every((p) => "sticks" in p && "dualChannel" in p),
  "every RAM listing labelled sticks/dualChannel");
console.log(`  info - dual-channel kits in data: ${kitRam.length} (${kitRam.map((p) => p.capacityGB + "GB@" + p.store).join(", ") || "none"})`);
const coolers = P.filter((p) => p.category === "cooler" && p.inStock !== false);
assert(coolers.length > 0, `cooler category populated (${coolers.length} available)`);
for (const u of ["gaming", "editing", "coding"]) {
  const r = E.bestBuild(P, 4000, u);
  if (r && kitRam.some((k) => k.ramType === r.build.ram.ramType && k.capacityGB >= 16)) {
    assert(r.build.ram.dualChannel || (r.build.ram.sticks || 1) >= 2 || r.build.ram.capacityGB >= 32,
      `${u} 4000 prefers dual-channel kit (chose ${r.build.ram.name})`);
  }
  if (r && r.build.cpu && (r.build.cpu.tray || /tray/i.test(r.build.cpu.name))) {
    assert(!!r.build.cooler, `${u} Tray build includes cooler in total`);
  }
}
assert(E.checkCompatibility({ ram: { capacityGB: 16, sticks: 1, dualChannel: false } })
  .some((i) => i.level === "warn" && /single-channel/i.test(i.message)), "single-stick RAM warns");
assert(E.checkCompatibility({ ram: { capacityGB: 32, sticks: 2, dualChannel: true } })
  .some((i) => i.level === "ok" && /dual-channel/i.test(i.message)), "dual-channel kit ok");
assert(E.checkCompatibility({ cpu: { socket: "AM5", name: "x Tray", tray: true },
    cooler: { sockets: ["AM4"], name: "c" } })
  .some((i) => i.level === "error" && /will not mount/i.test(i.message)), "cooler socket mismatch errors");
assert(E.checkCompatibility({ cpu: { socket: "AM4", name: "x Tray", tray: true },
    cooler: { sockets: [], name: "c" } })
  .some((i) => i.level === "warn" && /socket support unknown/i.test(i.message)), "unknown cooler sockets warn");
// Delivery math
assert(E.deliveryFor("Tunisianet", 299) === 8 && E.deliveryFor("Tunisianet", 300) === 0,
  "Tunisianet delivery free from 300 DT");
assert(E.deliveryFor("Spacenet", 100) === 7 && E.deliveryFor("Spacenet", 500) === 0,
  "Spacenet delivery 7 DT, free from 300 DT");
assert(E.deliveryFor("Wiki", 1000) === 7, "Wiki delivery estimate 7 DT");
const splitOpt = E.optionTotals({ cpu: { price: 400, store: "Wiki" },
  gpu: { price: 1000, store: "Tunisianet" }, ram: { price: 100, store: "Wiki" } });
assert(splitOpt.parts === 1500 && splitOpt.delivery === 7 && splitOpt.grand === 1507
  && splitOpt.storeCount === 2, `split totals parts+delivery (${JSON.stringify(splitOpt)})`);
// Purchasing options: split + single-store, honest unavailable
const gaming2500 = E.bestBuild(P, 2500, "gaming");
const purch = E.purchasingOptions(P, 2500, "gaming", gaming2500);
assert(purch.options.some((o) => o.kind === "split"), "purchasing options include split");
assert(purch.options.every((o) => o.grand === o.parts + o.delivery),
  "every purchasing option grand = parts + delivery");
for (const o of purch.options.filter((o) => o.kind === "single")) {
  assert(Object.values(o.build).every((part) => !part || part.store === o.store),
    `single-store option ${o.store} uses only that store`);
  assert(E.isCompatible(o.build), `single-store option ${o.store} compatible`);
}
console.log("  info - purchasing options gaming 2500:",
  purch.options.map((o) => `${o.label}=${o.grand}DT(parts ${o.parts}+del ${o.delivery})`).join(" | "),
  "| unavailable:", purch.unavailable.map((u) => `${u.store}:${u.reason}`).join("; ") || "none");
const storesInData = [...new Set(P.map((p) => p.store))];
console.log("  info - stores in data:", storesInData.join(", "));
assert(storesInData.includes("SBS") || storesInData.includes("MegaPC"),
  "at least one Phase B store present in data");

// --- v3.1: 2x identical sticks, confidence breakdown, version ---
assert(typeof E.VERSION === "string" && /^v\d/.test(E.VERSION), `version constant ${E.VERSION}`);
const expanded = E.expandRamOptions(P);
const twoX = expanded.filter((p) => p.buyTwo);
assert(twoX.length > 0, `2x identical-stick options derived (${twoX.length})`);
assert(twoX.every((p) => p.price === p.unitPrice * 2 && p.sticks === 2 && p.dualChannel
  && p.quantity === 2 && p.inStock !== false),
  "every 2x option priced at 2x unit, dual-channel, never from out-of-stock");
assert(twoX.every((p) => {
  const src = P.find((s) => `2x:${s.id}` === p.id);
  return src && src.store === p.store && src.capacityGB * 2 === p.capacityGB;
}), "2x options keep same store/SKU, double capacity");
assert(E.expandRamOptions(expanded).filter((p) => p.buyTwo).length === twoX.length,
  "expanding twice does not derive 2x-of-2x options");
// Real kit preferred over derived 2x at equal perf
const kitPart = { category: "ram", capacityGB: 32, sticks: 2, dualChannel: true, perf: 93, price: 798 };
const twoXPart = { ...kitPart, buyTwo: true };
assert(E.partScore("ram", kitPart, "editing") > E.partScore("ram", twoXPart, "editing"),
  "real kit scores above derived 2x at equal perf");
assert(E.partScore("ram", twoXPart, "editing")
  > E.partScore("ram", { category: "ram", capacityGB: 32, sticks: 1, dualChannel: false, perf: 85, price: 899 }, "editing"),
  "derived 2x scores above single 32GB stick for editing");
// Editing 3000: dual-channel 32GB now (kit or 2x), total uses full RAM price
const editing3000 = E.bestBuild(P, 3000, "editing");
assert(editing3000 && editing3000.build.ram.capacityGB >= 32
  && (editing3000.build.ram.dualChannel || editing3000.build.ram.sticks >= 2),
  `editing 3000 RAM is 32GB dual-channel (${editing3000?.build.ram.name} ${editing3000?.build.ram.price}DT)`);
assert(editing3000 && E.totalPrice(editing3000.build) === editing3000.total,
  "editing total includes full (2x) RAM price");
assert(!E.checkCompatibility(editing3000.build)
  .some((i) => i.level === "warn" && /single-channel/i.test(i.message)),
  "no single-channel warning when RAM is dual-channel");
if (editing3000.build.ram.buyTwo) {
  assert(E.checkCompatibility(editing3000.build)
    .some((i) => i.level === "ok" && /buy 2/.test(i.message)),
    "2x RAM compatibility message says buy 2");
  const opt = E.optionTotals(editing3000.build);
  assert(opt.byStore[editing3000.build.ram.store] >= editing3000.build.ram.price,
    "delivery subtotal counts both sticks");
}
console.log(`  info - editing 3000 RAM: ${editing3000.build.ram.name} = ${editing3000.build.ram.price}DT @ ${editing3000.build.ram.store}, total ${editing3000.total}DT`);
// Confidence breakdown
const conf = E.confidence(gaming2500.build, D.fetchedAt);
assert(conf.confirmed + conf.unknown + conf.out === conf.parts,
  `confidence stock counts sum to parts (${conf.confirmed}+${conf.unknown}+${conf.out}=${conf.parts})`);
assert(conf.rows.length === 5 && conf.rows.every((r) => r.label && r.status && r.detail),
  "confidence has 5 labelled rows");
assert(conf.rows[4].status === "not confirmed" && /confirm/i.test(conf.rows[4].detail),
  "final checkout total honestly not confirmed");
assert(conf.deliveryRows.every((d) => typeof d.verified === "boolean"
  && (d.verified ? /published|free/.test(d.detail) : /estimate/.test(d.detail))),
  "delivery rows label published rule vs estimate");
assert(conf.totals.grand === conf.totals.parts + conf.totals.delivery,
  "confidence totals grand = parts + delivery");
console.log("  info - gaming 2500 confidence:",
  conf.rows.map((r) => `${r.label}=${r.status}`).join(" | "));

// --- v3.2: limited-deal dates ---
const promoFull = E.dealInfo({ name: "X", price: 800, oldPrice: 1000, promo: true,
  promoStart: "2026-12-10", promoEnd: "2026-12-31" });
assert(promoFull && promoFull.pct === 20 && /from 2026-12-10 to 2026-12-31/.test(promoFull.label),
  `promo with dates labelled from-to (${promoFull?.label})`);
const promoNoEnd = E.dealInfo({ name: "X", price: 800, oldPrice: 1000, promo: true });
assert(promoNoEnd && /no end date published/.test(promoNoEnd.label) && !/until/.test(promoNoEnd.label),
  "promo without published end never invents a date");
const promoFlagOnly = E.dealInfo({ name: "X", price: 800, promo: true });
assert(promoFlagOnly && promoFlagOnly.pct === null && /Promo/.test(promoFlagOnly.label),
  "store-flagged promo without old price shows no fake percentage");
const drop = E.dealInfo({ name: "X", price: 900, prevPrice: 1000, priceChangedAt: "2026-12-18" });
assert(drop && drop.kind === "drop" && /since 2026-12-18/.test(drop.label),
  `tracked price drop labelled since scrape date (${drop?.label})`);
assert(E.dealInfo({ name: "X", price: 900, prevPrice: 800, priceChangedAt: "2026-12-18" }) === null,
  "price rise is not a deal");
assert(E.dealInfo({ name: "X", price: 900, firstSeen: "2026-12-17" }) === null,
  "plain listing gets no deal badge");
const dealsRow = conf.rows.find((r) => r.label === "Deals & listing dates");
assert(dealsRow && /first seen|no promo|Promo|Price drop/.test(dealsRow.detail),
  `confidence deals row present (${dealsRow?.status})`);
assert(P.every((p) => !p.oldPrice || p.oldPrice > p.price),
  "every oldPrice in data is above current price");
assert(P.every((p) => !p.promoEnd || /^20\d\d-\d\d-\d\d$/.test(p.promoEnd)),
  "promoEnd dates are ISO when present");
console.log(`  info - promos in data: ${P.filter((p) => p.promo).length}, with oldPrice: ${P.filter((p) => p.oldPrice).length}, with end date: ${P.filter((p) => p.promoEnd).length}, price drops: ${P.filter((p) => p.prevPrice && p.price < p.prevPrice).length}`);


// --- v3.3 security hardening: malicious fixtures ---
// URL allowlist: javascript:/data:/protocol-relative/wrong-host/creds/port
for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)",
    "data:text/html,<script>alert(1)</script>", "//evil.tn/x",
    "https://tunisianet.com.tn.evil.tn/x", "https://evil.tn/x",
    "http://spacenet.tn/x", "https://user:pass@spacenet.tn/x",
    "https://spacenet.tn:8443/x", " https://spacenet.tn/x",
    "java\tscript:alert(1)", "", null, 42]) {
  assert(E.safeUrl(bad, "Spacenet") === null, `safeUrl rejects ${JSON.stringify(bad)}`);
}
assert(E.safeUrl("https://spacenet.tn/gpu/1-rtx.html", "Spacenet")
  === "https://spacenet.tn/gpu/1-rtx.html", "safeUrl allows real store URL");
assert(E.safeUrl("https://www.tunisianet.com.tn/x.html", "Tunisianet") !== null,
  "safeUrl allows www host for Tunisianet");
assert(E.safeUrl("https://spacenet.tn/x", "Wiki") === null,
  "safeUrl rejects another store's host under Wiki name");
assert(P.every((p) => E.safeUrl(p.url, p.store) !== null),
  "every URL in current data passes the allowlist");
// Script-tag name stays inert text
assert(!/[<>]/.test(E.esc('<script>alert(1)</script>')), "script-tag name escaped");
// Price poisoning: RTX 4090-style listing at 25 DT must not win
const poisonGpu = { id: "evil", name: "Carte Graphique RTX 4060", category: "gpu",
  modelKey: "rtx4060", price: 25, store: "Wiki", url: "https://wiki.tn/evil/",
  inStock: true, tdp: 115, perf: 70 };
const poisoned = [...P.map((p) => ({ ...p })), poisonGpu];
const poisonBuild = E.bestBuild(poisoned, 2500, "gaming");
assert(poisonGpu.suspicious === true, `poisoned 25 DT GPU quarantined (${poisonGpu.suspiciousReason})`);
assert(poisonBuild && poisonBuild.build.gpu.id !== "evil",
  `optimizer does not pick poisoned GPU (chose ${poisonBuild?.build.gpu.name} ${poisonBuild?.build.gpu.price}DT)`);
assert(!E.alternativesFor(poisoned, poisonBuild.build.gpu).some((p) => p.id === "evil"),
  "poisoned listing not shown as same-model alternative");
// Median rule + promo exemption + drop rule
const med = [1000, 1100, 1200].map((price, i) => ({ id: "m" + i, category: "gpu",
  modelKey: "rtx4060", price, store: "Wiki", inStock: true }));
const cheap = { id: "cheap", category: "gpu", modelKey: "rtx4060", price: 400,
  store: "Wiki", inStock: true };
const genuinePromo = { id: "promo", category: "gpu", modelKey: "rtx4060", price: 800,
  oldPrice: 1150, promo: true, store: "Wiki", inStock: true };
const bigDrop = { id: "drop", category: "cpu", modelKey: "ryzen5-5600", price: 200,
  prevPrice: 400, store: "Wiki", inStock: true };
E.flagSuspicious([...med, cheap, genuinePromo, bigDrop]);
assert(cheap.suspicious === true, "listing <50% of same-model median quarantined");
assert(!genuinePromo.suspicious, "genuine promo with oldPrice context not quarantined");
assert(bigDrop.suspicious === true, ">40% day-over-day drop quarantined");
// Share params: __proto__/constructor/huge/NaN budgets
assert(E.parseShareParams("?budget=2500&use=__proto__").use === null, "use=__proto__ rejected");
assert(E.parseShareParams("?use=constructor").use === null, "use=constructor rejected");
assert(E.parseShareParams("?use=gaming").use === "gaming", "use=gaming accepted");
assert(E.parseShareParams("?budget=9999999999").budget === 50000, "huge budget clamped to 50000");
assert(E.parseShareParams("?budget=NaN").budget === 0, "NaN budget -> 0");
assert(E.parseShareParams("?budget=-500").budget === 0, "negative budget clamped to 0");
assert(E.parseShareParams("?budget=1e999").budget === 0, "infinite budget -> 0");

// Complete-setup mode (v3.4): synthetic monitor fixtures on real tower data
const monitors = [
  { id: "mon1", category: "monitor", name: "Ecran Test 24\" FHD 144Hz IPS", price: 449,
    store: "Tunisianet", inStock: true, modelKey: "mon1", perf: 60,
    sizeInches: 24, refreshHz: 144, resolution: "FHD", panel: "IPS" },
  { id: "mon2", category: "monitor", name: "Ecran Test 27\" QHD 165Hz", price: 899,
    store: "Spacenet", inStock: true, modelKey: "mon2", perf: 75,
    sizeInches: 27, refreshHz: 165, resolution: "QHD", panel: null },
  { id: "monOut", category: "monitor", name: "Ecran Out 24\" 60Hz", price: 299,
    store: "Wiki", inStock: false, availability: "arrivage", modelKey: "monOut",
    perf: 35, sizeInches: 24, refreshHz: 60, resolution: "FHD", panel: null },
  { id: "monCheap", category: "monitor", name: "Ecran Poison 24\"", price: 40,
    store: "Wiki", inStock: true, modelKey: "monCheap", perf: 35, sizeInches: 24 },
];
// Strip real monitors from live data so fixtures are the only monitors;
// otherwise "no monitor data" and cheapest-monitor assertions break once
// the scrape actually contains monitors (broke 2026-12-20 scheduled run).
const PnoMon = P.filter((p) => p.category !== "monitor");
const withMon = [...PnoMon, ...monitors];
const setup = E.bestBuild(withMon, 3000, "gaming", { includeMonitor: true });
assert(setup && setup.build.monitor && setup.total <= 3000,
  `complete setup fits 3000 incl. monitor (total ${setup?.total}, monitor ${setup?.build.monitor?.price}DT)`);
assert(setup && setup.build.monitor.id !== "monOut" && setup.build.monitor.id !== "monCheap",
  "en-arrivage and poisoned monitors excluded from complete setup");
assert(setup && E.totalPrice(setup.build) === setup.total,
  "totalPrice includes monitor");
assert(E.bestBuild(PnoMon, 3000, "gaming", { includeMonitor: true }) === null,
  "no monitor data -> no complete setup (never invented)");
const towerOnly = E.bestBuild(withMon, 3000, "gaming");
assert(towerOnly && !towerOnly.build.monitor, "tower mode unchanged by monitor data");
const minSetup = E.cheapestBuild(withMon, "gaming", { includeMonitor: true });
assert(minSetup && minSetup.build.monitor.price === 449
  && minSetup.total === E.cheapestBuild(PnoMon, "gaming").total + 449,
  `cheapest complete setup = cheapest tower + cheapest usable monitor (${minSetup?.total})`);
const setupPurch = E.purchasingOptions(withMon, 3000, "gaming", setup, { includeMonitor: true });
assert(setupPurch.options.every((o) => o.build.monitor),
  "purchasing options all include monitor in complete-setup mode");
assert(setupPurch.options.filter((o) => o.kind === "single")
  .every((o) => o.build.monitor.store === o.store),
  "single-store complete setup buys monitor from same store");
assert(E.parseShareParams("?budget=2800&use=gaming&setup=1").setup === true
  && E.parseShareParams("?budget=2800").setup === false,
  "share param setup=1 parsed, absent = tower only");
assert(E.checkCompatibility(setup.build).some((i) => /Monitor included/.test(i.message)),
  "compatibility notes monitor included, peripherals not");


if (failures) { console.error(`\n${failures} assertion(s) FAILED`); process.exit(1); }
console.log("\nAll assertions passed.");
