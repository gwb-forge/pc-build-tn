const { CATEGORIES, USE_CASES, checkCompatibility, totalPrice, bestBuild, cheapestFor } = window.PCBuildTN;
const DATA = window.PC_BUILD_TN_DATA;
const products = DATA.products;
document.getElementById("fetchDate").textContent = DATA.fetchedAt;

const fmt = (n) => n.toLocaleString("fr-TN") + " DT";
const stockBadge = (p) => p.inStock === true ? '<span class="badge">in stock</span>'
  : p.inStock === false ? '<span class="badge out">out of stock</span>'
  : '<span class="badge unknown">stock unknown</span>';

function buildTable(build) {
  let rows = "";
  for (const cat of CATEGORIES) {
    const p = build[cat];
    if (!p) { rows += `<tr><td>${cat}</td><td colspan="3">Integrated graphics (no GPU)</td></tr>`; continue; }
    const cheap = cheapestFor(products, p);
    const note = cheap.id !== p.id ? `<br><small>Cheaper at ${cheap.store}: ${fmt(cheap.price)}</small>` : "";
    rows += `<tr><td>${cat}</td><td><a href="${p.url}" target="_blank" rel="noopener">${p.name}</a>${note}</td>
      <td>${p.store} ${stockBadge(p)}</td><td class="price">${fmt(p.price)}</td></tr>`;
  }
  return `<table><tr><th>Part</th><th>Product</th><th>Store</th><th>Price</th></tr>${rows}</table>`;
}

function issuesHtml(build) {
  return checkCompatibility(build).map((i) => `<div class="issue ${i.level}">${i.level === "error" ? "❌" : i.level === "warn" ? "⚠️" : "✅"} ${i.message}</div>`).join("");
}

function singleStoreNote(build) {
  const stores = [...new Set(CATEGORIES.map((c) => build[c]?.store).filter(Boolean))];
  return stores.length > 1
    ? `<p>🧾 Cheapest-per-part uses ${stores.length} stores (${stores.join(", ")}). Delivery fees per store are not included — sometimes one store for everything wins after delivery.</p>`
    : `<p>🧾 Everything from one store: ${stores[0]} — one delivery fee.</p>`;
}

// Tabs
const tabBudget = document.getElementById("tabBudget"), tabParts = document.getElementById("tabParts");
tabBudget.onclick = () => { tabBudget.classList.add("active"); tabParts.classList.remove("active");
  document.getElementById("budgetMode").hidden = false; document.getElementById("partsMode").hidden = true; };
tabParts.onclick = () => { tabParts.classList.add("active"); tabBudget.classList.remove("active");
  document.getElementById("partsMode").hidden = false; document.getElementById("budgetMode").hidden = true; };

// Budget mode
document.getElementById("findBuild").onclick = () => {
  const budget = Number(document.getElementById("budget").value);
  const useCase = document.getElementById("useCase").value;
  const result = bestBuild(products, budget, useCase);
  const el = document.getElementById("budgetResult");
  if (!result) { el.innerHTML = `<div class="issue error">No compatible in-stock build fits ${fmt(budget)} in the current dataset. Try a higher budget.</div>`; return; }
  const split = CATEGORIES.filter(c=>result.build[c]).map(c=>`${c} ${Math.round(result.build[c].price/result.total*100)}%`).join(" · ");
  el.innerHTML = `<div class="issue ok">⚖️ <b>${USE_CASES[useCase].label} balance:</b> ${USE_CASES[useCase].explain}<br><small>Budget split: ${split}</small></div>` + buildTable(result.build)
    + `<div class="total">Total: ${fmt(result.total)} <small>(budget ${fmt(budget)}, left ${fmt(budget - result.total)})</small></div>`
    + singleStoreNote(result.build) + issuesHtml(result.build);
};

// Parts mode
const pickers = document.getElementById("pickers");
const selects = {};
for (const cat of CATEGORIES) {
  const div = document.createElement("div"); div.className = "picker";
  const opts = products.filter((p) => p.category === cat).sort((a, b) => a.price - b.price)
    .map((p) => `<option value="${p.id}">${p.name} — ${fmt(p.price)} @ ${p.store}${p.inStock === false ? " (out of stock)" : ""}</option>`).join("");
  div.innerHTML = `<label>${cat}</label><select id="pick-${cat}"><option value="">— none —</option>${opts}</select>`;
  pickers.appendChild(div);
  selects[cat] = div.querySelector("select");
  selects[cat].onchange = renderParts;
}
function renderParts() {
  const build = {};
  for (const cat of CATEGORIES) build[cat] = products.find((p) => p.id === selects[cat].value) || null;
  const chosen = Object.fromEntries(Object.entries(build).filter(([, v]) => v));
  document.getElementById("partsResult").innerHTML =
    (Object.keys(chosen).length ? buildTable(chosen) + `<div class="total">Total: ${fmt(totalPrice(chosen))}</div>` + singleStoreNote(chosen) : "")
    + issuesHtml(build);
}
