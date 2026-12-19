const { VERSION, CATEGORIES, USE_CASES, esc, shortName, checkCompatibility, totalPrice,
        bestBuild, cheapestBuild, alternativesFor, purchasingOptions,
        optionTotals, expandRamOptions, confidence, dealInfo,
        safeUrl, flagSuspicious, parseShareParams } = window.PCBuildTN;
const DATA = window.PC_BUILD_TN_DATA;
const products = flagSuspicious(DATA.products); // quarantine poisoned prices
const pickerProducts = expandRamOptions(products); // adds 2× identical-stick RAM options
document.getElementById("fetchDate").textContent = DATA.fetchedAt || "unknown date";
const storeDates = DATA.storesUpdated || {};
const storeDatesText = Object.entries(storeDates).map(([s, d]) => `${s}: ${d}`).join(" · ");
document.getElementById("storeDates").textContent = storeDatesText;
document.getElementById("versionFooter").textContent =
  `PC Build TN ${VERSION} · prices fetched ${DATA.fetchedAt || "unknown date"} · per-store updates: ${storeDatesText}`;

const fmt = (n) => n.toLocaleString("fr-TN") + " DT";
// Confidence label: stock is only confirmed where the store declares it.
const stockBadge = (p) => p.availability === "arrivage"
  ? '<span class="badge out">en arrivage — not yet available (excluded)</span>'
  : p.inStock === true
    ? '<span class="badge">✓ confirmed in stock</span>'
    : p.inStock === false
      ? '<span class="badge out">out of stock (excluded)</span>'
      : '<span class="badge unknown">stock unknown — confirm</span>';
const dealBadge = (p) => { const d = dealInfo(p);
  return d ? `<div class="alt deal">${esc(d.label)}</div>` : ""; };
const suspiciousBadge = (p) => p.suspicious
  ? `<div class="alt deal">⚠️ ${esc(p.suspiciousReason || "unusually cheap — verify before purchase")}</div>` : "";
const CAT_LABEL = { cpu: "CPU", motherboard: "Motherboard", ram: "RAM", gpu: "GPU",
                    ssd: "SSD", psu: "PSU", case: "Case", cooler: "Cooler",
                    monitor: "Monitor" };

function buildTable(build) {
  let cards = "";
  for (const cat of [...CATEGORIES, ...(build.monitor ? ["monitor"] : [])]) {
    const p = build[cat];
    if (!p) {
      const label = cat === "gpu" ? "Integrated graphics (no GPU)"
        : cat === "cooler" ? (build.cpu?.coolerIncluded === true
            ? "Stock cooler included with boxed CPU" : "No separate cooler selected")
        : "—";
      cards += `<div class="part"><div class="part-cat">${CAT_LABEL[cat]}</div>
        <div class="part-main">${esc(label)}</div><div class="price">0 DT</div></div>`;
      continue;
    }
    const monitorNote = cat === "monitor"
      ? `<div class="alt">${[p.sizeInches ? p.sizeInches + '"' : null, p.resolution,
          p.refreshHz ? p.refreshHz + "Hz" : "refresh rate not stated — confirm",
          p.panel].filter(Boolean).map(esc).join(" · ")}</div>` : "";
    const ramNote = cat === "ram"
      ? `<div class="alt">${p.buyTwo
          ? `2× identical sticks (buy 2): ${p.capacityGB}GB total dual-channel — price shown is for both (${fmt(p.unitPrice)} each)`
          : p.dualChannel || (p.sticks || 1) >= 2
          ? `Dual-channel kit: ${p.sticks || 2} sticks, ${p.capacityGB}GB total`
          : `Single stick, single-channel (${p.capacityGB}GB)`}</div>` : "";
    const alt = alternativesFor(products, p)[0];
    const note = alt
      ? `<div class="alt">${alt.price < p.price ? "Cheaper same model" : "Same model also"} at
         ${esc(alt.store)}: ${fmt(alt.price)} ${stockBadge(alt)}</div>` : "";
    const href = safeUrl(p.url, p.store);
    const titleHtml = href
      ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(p.name)}">${esc(shortName(p.name))}</a>`
      : `<span title="${esc(p.name)}">${esc(shortName(p.name))}</span> <span class="badge out">link blocked (unexpected store address)</span>`;
    cards += `<div class="part">
      <div class="part-cat">${CAT_LABEL[cat]}</div>
      <div class="part-main">${titleHtml}${suspiciousBadge(p)}${dealBadge(p)}${monitorNote}${ramNote}${note}
        <div class="part-store">${esc(p.store)} ${stockBadge(p)}</div></div>
      <div class="price">${fmt(p.price)}</div></div>`;
  }
  return `<div class="parts">${cards}</div>`;
}

function issuesHtml(build) {
  return checkCompatibility(build).map((i) =>
    `<div class="issue ${i.level}">${i.level === "error" ? "❌" : i.level === "warn" ? "⚠️" : "✅"} ${esc(i.message)}</div>`).join("");
}

// Purchase-confidence breakdown (ChatGPT v3): verified vs estimated, honestly.
function confidenceHtml(build) {
  const c = confidence(build, DATA.fetchedAt);
  const rows = c.rows.map((r) => `<div class="part">
      <div class="part-cat">${esc(r.label)}</div>
      <div class="part-main"><b>${esc(r.status)}</b>
        <div class="part-store">${esc(r.detail)}</div></div></div>`).join("");
  return `<h3>🔎 Purchase confidence — what is verified, what is not</h3><div class="parts">${rows}</div>`;
}
function confidenceSummary(build) {
  const c = confidence(build, DATA.fetchedAt);
  const dealsRow = c.rows.find((r) => r.label === "Deals & listing dates");
  return `stock ${c.confirmed}/${c.parts} confirmed · delivery ${c.deliveryRows.every((d) => d.verified) ? "published rules" : "partly estimated"}${dealsRow && dealsRow.status !== "no limited deals" ? ` · 🏷️ ${dealsRow.status}` : ""} · final total not confirmed`;
}

function freshnessHtml() {
  const fetched = DATA.fetchedAt || "unknown date";
  const ageDays = DATA.fetchedAt
    ? Math.floor((Date.now() - Date.parse(DATA.fetchedAt)) / 86400000) : null;
  const stale = ageDays !== null && ageDays > 2
    ? ` ⚠️ That is ${ageDays} days old — prices may have moved.` : "";
  return `<p><small>🕒 Prices fetched ${esc(fetched)} (${esc(storeDatesText)}).${esc(stale)}
    Confirm price and stock on the store page before buying.</small></p>`;
}

function purchasingHtml(budget, useCase, result, opts) {
  const { options, unavailable } = purchasingOptions(products, budget, useCase, result, opts);
  if (!options.length) return "";
  const best = options[0].grand;
  const rows = options.map((o) => `<div class="part">
      <div class="part-cat">${o.kind === "split" ? "Split" : "Single store"}</div>
      <div class="part-main"><b>${esc(o.label)}</b>
        <div class="part-store">${o.storeCount} store${o.storeCount > 1 ? "s" : ""} (${esc(o.stores.join(", "))}) ·
        parts ${fmt(o.parts)} + est. delivery ${fmt(o.delivery)}${o.grand === best ? " · 🏆 cheapest overall" : ` · +${fmt(o.grand - best)} vs cheapest`}</div>
        <div class="part-store">🔎 ${esc(confidenceSummary(o.build))}</div></div>
      <div class="price">${fmt(o.grand)}</div></div>`).join("");
  const un = unavailable.length
    ? `<p><small>Cannot complete this build within budget: ${unavailable.map((u) =>
        `${esc(u.store)} (${esc(u.reason)})`).join("; ")}.</small></p>` : "";
  return `<h3>🧾 Purchasing options (with estimated delivery)</h3><div class="parts">${rows}</div>
    <p><small>Delivery is an estimate per store order — Tunisianet/Spacenet publish free delivery from 300 DT,
    Wiki ~7 DT; SBS/MegaPC estimated at 8 DT. Confirm delivery with the store before buying.</small></p>${un}`;
}

function singleStoreNote(build) {
  const o = optionTotals(build);
  return `<p>🧾 ${o.storeCount} store${o.storeCount > 1 ? "s" : ""} (${esc(o.stores.join(", "))}):
    parts ${fmt(o.parts)} + estimated delivery ${fmt(o.delivery)} = <b>${fmt(o.grand)}</b>.
    Delivery is an estimate — confirm with the store.</p>`;
}

// Tabs
const tabBudget = document.getElementById("tabBudget"), tabParts = document.getElementById("tabParts");
tabBudget.onclick = () => { tabBudget.classList.add("active"); tabParts.classList.remove("active");
  document.getElementById("budgetMode").hidden = false; document.getElementById("partsMode").hidden = true; };
tabParts.onclick = () => { tabParts.classList.add("active"); tabBudget.classList.remove("active");
  document.getElementById("partsMode").hidden = false; document.getElementById("budgetMode").hidden = true; };

// Share image: clean build summary PNG drawn locally on a canvas.
// Only listing data already on the page; site name + price date on it.
function downloadShareImage(result, budget, useCase) {
  const W = 1200, H = 630, cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const x = cv.getContext("2d");
  x.fillStyle = "#101418"; x.fillRect(0, 0, W, H);
  x.fillStyle = "#f5c542"; x.fillRect(0, 0, W, 10);
  x.fillStyle = "#ffffff"; x.font = "bold 44px system-ui, sans-serif";
  x.fillText("PC Build TN", 48, 74);
  x.font = "28px system-ui, sans-serif"; x.fillStyle = "#cfd8e3";
  const setup = result.build.monitor ? "complete setup (monitor included)" : "tower only";
  x.fillText(`${USE_CASES[useCase].label} build · budget ${fmt(budget)} · ${setup}`, 48, 118);
  let y = 176;
  x.font = "25px system-ui, sans-serif";
  for (const cat of [...CATEGORIES, ...(result.build.monitor ? ["monitor"] : [])]) {
    const part = result.build[cat];
    x.fillStyle = "#8fa3b8"; x.fillText(CAT_LABEL[cat], 48, y);
    x.fillStyle = "#ffffff";
    const name = part ? shortName(part.name) : (cat === "gpu" ? "Integrated graphics" : "—");
    x.fillText(name.length > 52 ? name.slice(0, 51) + "…" : name, 240, y);
    x.textAlign = "right";
    x.fillText(part ? fmt(part.price) : "0 DT", W - 48, y);
    x.textAlign = "left";
    y += 42;
  }
  x.fillStyle = "#f5c542"; x.font = "bold 34px system-ui, sans-serif";
  x.fillText(`Parts total: ${fmt(result.total)}`, 48, y + 14);
  x.fillStyle = "#cfd8e3"; x.font = "24px system-ui, sans-serif";
  x.fillText(`pc-build-tn.netlify.app · prices fetched ${DATA.fetchedAt || "unknown date"} · confirm stock before buying`, 48, H - 36);
  cv.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `pc-build-tn-${useCase}-${budget}dt.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }, "image/png");
}

// Budget mode
function runBudget(pushUrl = true) {
  const rawBudget = Number(document.getElementById("budget").value);
  const budget = Number.isFinite(rawBudget) ? Math.min(50000, Math.max(0, rawBudget)) : 0;
  const rawUse = document.getElementById("useCase").value;
  const useCase = Object.hasOwn(USE_CASES, rawUse) ? rawUse : "gaming";
  const includeMonitor = document.getElementById("includeMonitor").checked;
  const opts = { includeMonitor };
  const el = document.getElementById("budgetResult");
  if (pushUrl && window.history?.replaceState) {
    const q = `?budget=${encodeURIComponent(budget)}&use=${encodeURIComponent(useCase)}${includeMonitor ? "&setup=1" : ""}`;
    window.history.replaceState(null, "", window.location.pathname + q);
  }
  const shareUrl = window.location.href.split("?")[0]
    + `?budget=${encodeURIComponent(budget)}&use=${encodeURIComponent(useCase)}${includeMonitor ? "&setup=1" : ""}`;
  const shareText = `PC Build TN: ${USE_CASES[useCase].label} build for ${fmt(budget)}${includeMonitor ? " (complete setup with monitor)" : ""} — ${shareUrl}`;
  const shareHtml = `<div class="share">
    <button id="copyLink" type="button">🔗 Copy link</button>
    <button id="shareImage" type="button">🖼️ Download build image</button>
    <a class="share-wa" target="_blank" rel="noopener"
       href="https://wa.me/?text=${encodeURIComponent(shareText)}">💬 WhatsApp</a></div>`;
  const result = bestBuild(products, budget, useCase, opts);
  if (!result) {
    const min = cheapestBuild(products, useCase, opts);
    const noMonitor = includeMonitor && !products.some((p) => p.category === "monitor" && p.inStock !== false && !p.suspicious)
      ? " No monitor listings are available in the current price data yet, so a complete setup cannot be priced honestly right now." : "";
    el.innerHTML = `<div class="issue error">No compatible ${includeMonitor ? "complete setup" : "build"} fits ${fmt(budget)} with current listed prices.${esc(noMonitor)}`
      + (min ? ` Cheapest ${esc(USE_CASES[useCase].label.toLowerCase())} build right now: <b>~${fmt(min.total)}</b>.` : "")
      + `</div>` + shareHtml;
  } else {
    const split = [...CATEGORIES, "monitor"].filter((c) => result.build[c])
      .map((c) => `${CAT_LABEL[c]} ${Math.round(result.build[c].price / result.total * 100)}%`).join(" · ");
    el.innerHTML = `<div class="issue ok">⚖️ <b>${esc(USE_CASES[useCase].label)} balance:</b> ${esc(USE_CASES[useCase].explain)}<br><small>Budget split: ${esc(split)}</small></div>`
      + buildTable(result.build)
      + `<div class="total">Parts total: ${fmt(result.total)} <small>(budget ${fmt(budget)}, left ${fmt(budget - result.total)} before delivery)</small></div>`
      + freshnessHtml()
      + purchasingHtml(budget, useCase, result, opts) + confidenceHtml(result.build)
      + issuesHtml(result.build) + shareHtml;
  }
  const imgBtn = document.getElementById("shareImage");
  if (imgBtn) imgBtn.onclick = () => {
    if (result) downloadShareImage(result, budget, useCase);
    else imgBtn.textContent = "No build to share yet";
  };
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
  const opts = pickerProducts.filter((p) => p.category === cat).sort((a, b) => a.price - b.price)
    .map((p) => { const d = dealInfo(p); return `<option value="${esc(p.id)}">${p.buyTwo ? "2× identical sticks (buy 2): " : ""}${esc(shortName(p.name))} — ${fmt(p.price)}${p.buyTwo ? " for both" : ""} @ ${esc(p.store)}${d ? ` · ${esc(d.label)}` : ""}${p.suspicious ? " · ⚠️ unusually cheap — verify before purchase" : ""}${p.availability === "arrivage" ? " (en arrivage — not yet available)" : p.inStock === false ? " (out of stock)" : p.inStock === true ? " (in stock)" : " (stock unknown)"}</option>`; }).join("");
  div.innerHTML = `<label>${CAT_LABEL[cat]}</label><select id="pick-${cat}"><option value="">— none —</option>${opts}</select>`;
  pickers.appendChild(div);
  selects[cat] = div.querySelector("select");
  selects[cat].onchange = renderParts;
}
function renderParts() {
  const build = {};
  for (const cat of CATEGORIES) build[cat] = pickerProducts.find((p) => p.id === selects[cat].value) || null;
  const chosen = Object.fromEntries(Object.entries(build).filter(([, v]) => v));
  document.getElementById("partsResult").innerHTML =
    (Object.keys(chosen).length
      ? buildTable(chosen) + `<div class="total">Total: ${fmt(totalPrice(chosen))}</div>`
        + singleStoreNote(chosen) + confidenceHtml(chosen)
      : "")
    + issuesHtml(build);
}

// Default result on load; URL params (?budget=&use=) win over defaults.
(function init() {
  const { budget, use, setup } = parseShareParams(window.location.search);
  if (budget >= 800) document.getElementById("budget").value = budget;
  if (use) document.getElementById("useCase").value = use;
  if (setup) document.getElementById("includeMonitor").checked = true;
  runBudget(false);
})();
