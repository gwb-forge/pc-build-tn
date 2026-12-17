const { CATEGORIES, USE_CASES, esc, shortName, checkCompatibility, totalPrice,
        bestBuild, cheapestBuild, alternativesFor } = window.PCBuildTN;
const DATA = window.PC_BUILD_TN_DATA;
const products = DATA.products;
document.getElementById("fetchDate").textContent = DATA.fetchedAt || "unknown date";
const storeDates = DATA.storesUpdated || {};
document.getElementById("storeDates").textContent =
  Object.entries(storeDates).map(([s, d]) => `${s}: ${d}`).join(" · ");

const fmt = (n) => n.toLocaleString("fr-TN") + " DT";
// Confidence label: stock is only confirmed where the store declares it.
const stockBadge = (p) => p.inStock === true
  ? '<span class="badge">✓ confirmed in stock</span>'
  : p.inStock === false
    ? '<span class="badge out">out of stock (excluded)</span>'
    : '<span class="badge unknown">stock unknown — confirm</span>';
const CAT_LABEL = { cpu: "CPU", motherboard: "Motherboard", ram: "RAM", gpu: "GPU",
                    ssd: "SSD", psu: "PSU", case: "Case" };

function buildTable(build) {
  let cards = "";
  for (const cat of CATEGORIES) {
    const p = build[cat];
    if (!p) {
      cards += `<div class="part"><div class="part-cat">${CAT_LABEL[cat]}</div>
        <div class="part-main">Integrated graphics (no GPU)</div><div class="price">0 DT</div></div>`;
      continue;
    }
    const alt = alternativesFor(products, p)[0];
    const note = alt
      ? `<div class="alt">${alt.price < p.price ? "Cheaper same model" : "Same model also"} at
         ${esc(alt.store)}: ${fmt(alt.price)} ${stockBadge(alt)}</div>` : "";
    cards += `<div class="part">
      <div class="part-cat">${CAT_LABEL[cat]}</div>
      <div class="part-main"><a href="${esc(p.url)}" target="_blank" rel="noopener"
        title="${esc(p.name)}">${esc(shortName(p.name))}</a>${note}
        <div class="part-store">${esc(p.store)} ${stockBadge(p)}</div></div>
      <div class="price">${fmt(p.price)}</div></div>`;
  }
  return `<div class="parts">${cards}</div>`;
}

function issuesHtml(build) {
  return checkCompatibility(build).map((i) =>
    `<div class="issue ${i.level}">${i.level === "error" ? "❌" : i.level === "warn" ? "⚠️" : "✅"} ${esc(i.message)}</div>`).join("");
}

function singleStoreNote(build) {
  const stores = [...new Set(CATEGORIES.map((c) => build[c]?.store).filter(Boolean))];
  return stores.length > 1
    ? `<p>🧾 Cheapest-per-part uses ${stores.length} stores (${esc(stores.join(", "))}). Delivery fees per store are not included — sometimes one store for everything wins after delivery.</p>`
    : `<p>🧾 Everything from one store: ${esc(stores[0] || "")} — one delivery fee.</p>`;
}

// Tabs
const tabBudget = document.getElementById("tabBudget"), tabParts = document.getElementById("tabParts");
tabBudget.onclick = () => { tabBudget.classList.add("active"); tabParts.classList.remove("active");
  document.getElementById("budgetMode").hidden = false; document.getElementById("partsMode").hidden = true; };
tabParts.onclick = () => { tabParts.classList.add("active"); tabBudget.classList.remove("active");
  document.getElementById("partsMode").hidden = false; document.getElementById("budgetMode").hidden = true; };

// Budget mode
function runBudget(pushUrl = true) {
  const budget = Number(document.getElementById("budget").value);
  const useCase = document.getElementById("useCase").value;
  const el = document.getElementById("budgetResult");
  if (pushUrl && window.history?.replaceState) {
    const q = `?budget=${encodeURIComponent(budget)}&use=${encodeURIComponent(useCase)}`;
    window.history.replaceState(null, "", window.location.pathname + q);
  }
  const shareUrl = window.location.href.split("?")[0]
    + `?budget=${encodeURIComponent(budget)}&use=${encodeURIComponent(useCase)}`;
  const shareText = `PC Build TN: ${USE_CASES[useCase].label} build for ${fmt(budget)} — ${shareUrl}`;
  const shareHtml = `<div class="share">
    <button id="copyLink" type="button">🔗 Copy link</button>
    <a class="share-wa" target="_blank" rel="noopener"
       href="https://wa.me/?text=${encodeURIComponent(shareText)}">💬 WhatsApp</a></div>`;
  const result = bestBuild(products, budget, useCase);
  if (!result) {
    const min = cheapestBuild(products, useCase);
    el.innerHTML = `<div class="issue error">No compatible build fits ${fmt(budget)} with current listed prices.`
      + (min ? ` Cheapest ${esc(USE_CASES[useCase].label.toLowerCase())} build right now: <b>~${fmt(min.total)}</b>.` : "")
      + `</div>` + shareHtml;
  } else {
    const split = CATEGORIES.filter((c) => result.build[c])
      .map((c) => `${CAT_LABEL[c]} ${Math.round(result.build[c].price / result.total * 100)}%`).join(" · ");
    el.innerHTML = `<div class="issue ok">⚖️ <b>${esc(USE_CASES[useCase].label)} balance:</b> ${esc(USE_CASES[useCase].explain)}<br><small>Budget split: ${esc(split)}</small></div>`
      + buildTable(result.build)
      + `<div class="total">Total: ${fmt(result.total)} <small>(budget ${fmt(budget)}, left ${fmt(budget - result.total)})</small></div>`
      + singleStoreNote(result.build) + issuesHtml(result.build) + shareHtml;
  }
  const copyBtn = document.getElementById("copyLink");
  if (copyBtn) copyBtn.onclick = async () => {
    try { await navigator.clipboard.writeText(shareUrl); copyBtn.textContent = "✓ Copied"; }
    catch { copyBtn.textContent = shareUrl; }
  };
}
document.getElementById("findBuild").onclick = () => runBudget();

// Parts mode
const pickers = document.getElementById("pickers");
const selects = {};
for (const cat of CATEGORIES) {
  const div = document.createElement("div"); div.className = "picker";
  const opts = products.filter((p) => p.category === cat).sort((a, b) => a.price - b.price)
    .map((p) => `<option value="${esc(p.id)}">${esc(shortName(p.name))} — ${fmt(p.price)} @ ${esc(p.store)}${p.inStock === false ? " (out of stock)" : p.inStock === true ? " (in stock)" : " (stock unknown)"}</option>`).join("");
  div.innerHTML = `<label>${CAT_LABEL[cat]}</label><select id="pick-${cat}"><option value="">— none —</option>${opts}</select>`;
  pickers.appendChild(div);
  selects[cat] = div.querySelector("select");
  selects[cat].onchange = renderParts;
}
function renderParts() {
  const build = {};
  for (const cat of CATEGORIES) build[cat] = products.find((p) => p.id === selects[cat].value) || null;
  const chosen = Object.fromEntries(Object.entries(build).filter(([, v]) => v));
  document.getElementById("partsResult").innerHTML =
    (Object.keys(chosen).length
      ? buildTable(chosen) + `<div class="total">Total: ${fmt(totalPrice(chosen))}</div>` + singleStoreNote(chosen)
      : "")
    + issuesHtml(build);
}

// Default result on load; URL params (?budget=&use=) win over defaults.
(function init() {
  const q = new URLSearchParams(window.location.search);
  const budget = Number(q.get("budget"));
  if (budget >= 800) document.getElementById("budget").value = budget;
  if (USE_CASES[q.get("use")]) document.getElementById("useCase").value = q.get("use");
  runBudget(false);
})();
