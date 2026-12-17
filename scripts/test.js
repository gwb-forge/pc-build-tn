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
assert(nr400 && nr400.formFactors.join() === "mATX", "NR400 is mATX only");
assert(E.checkCompatibility({ motherboard: atxBoard, case: nr400 })
  .some((i) => i.level === "error"), "ATX board + NR400 = form factor error");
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
assert(m100r.length === 1, "MSI MAG FORGE M100R listed once at Tunisianet");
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

if (failures) { console.error(`\n${failures} assertion(s) FAILED`); process.exit(1); }
console.log("\nAll assertions passed.");
