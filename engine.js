// PC Build TN compatibility + optimizer engine. Works in browser and Node.
(function (root) {
  const VERSION = "v3.4.1";
  const CATEGORIES = ["cpu", "motherboard", "ram", "gpu", "ssd", "psu", "case", "cooler"];
  // Delivery estimates (DT). Free-above thresholds verified on store pages
  // 2026-12-17: Tunisianet and Spacenet publish free delivery from 300 DT;
  // Wiki publishes ~7 DT for small items. SBS/MegaPC fees unverified:
  // 8 DT is a labelled estimate. Always confirm with the store.
  const DELIVERY = {
    Tunisianet: { fee: 8, freeAbove: 300, verified: true },
    Spacenet: { fee: 7, freeAbove: 300, verified: true },
    Wiki: { fee: 7, freeAbove: null, verified: true },
    SBS: { fee: 8, freeAbove: null, verified: false },
    MegaPC: { fee: 8, freeAbove: null, verified: false },
  };
  function deliveryFor(store, subtotal) {
    const d = DELIVERY[store] || { fee: 8, freeAbove: null, verified: false };
    if (d.freeAbove && subtotal >= d.freeAbove) return 0;
    return d.fee;
  }
  // Categories where modelKey truly identifies the same model across stores.
  // RAM/SSD/PSU/case keys are per-listing slugs: never claim "same model".
  const SAME_MODEL_CATS = new Set(["cpu", "gpu", "motherboard"]);

  // Escape store-provided strings before any innerHTML interpolation.
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // Product-link allowlist (v3.3 security): store data is untrusted, and
  // esc() cannot stop a javascript:/data: href or a phishing domain.
  // Only https URLs on the exact host(s) of the named store are clickable.
  const STORE_HOSTS = {
    Tunisianet: ["tunisianet.com.tn", "www.tunisianet.com.tn"],
    Spacenet: ["spacenet.tn"],
    Wiki: ["wiki.tn"],
    SBS: ["sbsinformatique.com", "www.sbsinformatique.com"],
    MegaPC: ["megapc.tn"],
  };
  function safeUrl(url, store) {
    if (typeof url !== "string" || /[\s\u0000-\u001f\u007f]/.test(url)) return null;
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== "https:" || u.username || u.password) return null;
    if (u.port && u.port !== "443") return null;
    const allowed = store ? STORE_HOSTS[store] : Object.values(STORE_HOSTS).flat();
    if (!allowed || !allowed.includes(u.hostname.toLowerCase())) return null;
    return u.href;
  }

  // Price-anomaly quarantine (v3.3): a poisoned/compromised listing must
  // not win builds. Flagged when priced <50% of the same-model median,
  // below an absurd category floor, or dropped >40% since our last check.
  // A genuine promo (barred old price near the reference, discount <=50%
  // off that old price) is not quarantined solely for being discounted.
  const PRICE_FLOORS = { cpu: 150, motherboard: 80, ram: 60, gpu: 250,
                         ssd: 80, psu: 60, case: 35, cooler: 20, monitor: 150 };
  const median = (xs) => { const s = [...xs].sort((a, b) => a - b);
    return s.length ? s[Math.floor(s.length / 2)] : null; };
  function flagSuspicious(products) {
    const byModel = {};
    for (const p of products) {
      if (p.inStock === false || !(p.price > 0)) continue;
      const k = `${p.category}|${p.modelKey}`;
      (byModel[k] = byModel[k] || []).push(p.price);
    }
    for (const p of products) {
      // Monotonic: a flag set against the full catalogue (or by the
      // scraper) is never cleared by recomputing on a store subset.
      if (p.suspicious || !(p.price > 0)) continue;
      const promoExempt = (reference) => p.oldPrice > p.price
        && p.price >= 0.5 * p.oldPrice
        && (!reference || p.oldPrice >= 0.7 * reference);
      const prices = byModel[`${p.category}|${p.modelKey}`] || [];
      const med = prices.length >= 3 ? median(prices) : null;
      if (med && p.price < 0.5 * med && !promoExempt(med)) {
        p.suspicious = true;
        p.suspiciousReason = `unusually cheap — verify before purchase (listed ${Math.round(p.price)} DT vs ~${Math.round(med)} DT median for this model)`;
      } else if (p.price < (PRICE_FLOORS[p.category] ?? 20) && !promoExempt(PRICE_FLOORS[p.category])) {
        p.suspicious = true;
        p.suspiciousReason = `unusually cheap — verify before purchase (listed ${Math.round(p.price)} DT, below the plausible floor for a ${p.category})`;
      } else if (p.prevPrice && p.price < 0.6 * p.prevPrice && !promoExempt(p.prevPrice)) {
        p.suspicious = true;
        p.suspiciousReason = `unusually cheap — verify before purchase (dropped from ${Math.round(p.prevPrice)} DT to ${Math.round(p.price)} DT since our last check)`;
      }
    }
    return products;
  }
  const usable = (p) => p.inStock !== false && !p.suspicious;

  // Short display name: strip French store-title prefixes.
  function shortName(name) {
    return String(name || "")
      .replace(/^(processeur( de bureau)?|carte (mère|mere|méther|graphique|graphique gaming)|barrette (mémoire|memoire)( gaming)?|kit (mémoire|memoire)|bo[iî]tier( gaming| gamer)?|disque dur ssd|ssd|alimentation( pc)?|refroidisseur( processeur| cpu)?|ventirad|mémoire|memoire|écran|ecran|moniteur( gaming| gamer)?)\s+/i, "")
      .replace(/^(gaming|gamer)\s+/i, "")
      .trim() || String(name || "");
  }

  function estimatedDraw(build) {
    return (build.cpu?.tdp || 65) + (build.gpu?.tdp || 0) + 150;
  }

  // Returns list of {level:'error'|'warn'|'ok', message}
  function checkCompatibility(build) {
    const issues = [];
    const { cpu, motherboard: mb, ram, gpu, psu, case: pcCase, cooler } = build;
    if (cpu && mb && cpu.socket && mb.socket && cpu.socket !== mb.socket) {
      issues.push({ level: "error", message: `CPU socket ${cpu.socket} does not fit motherboard socket ${mb.socket}. Pick a ${cpu.socket} motherboard or a ${mb.socket} CPU.` });
    } else if (cpu && mb) {
      issues.push({ level: "ok", message: `CPU and motherboard both use socket ${cpu.socket}.` });
    }
    if (ram && mb && ram.ramType && mb.ramType && ram.ramType !== mb.ramType) {
      issues.push({ level: "error", message: `RAM is ${ram.ramType} but the motherboard only takes ${mb.ramType}. They are physically different sticks and will not fit.` });
    } else if (ram && mb && ram.ramType && mb.ramType) {
      issues.push({ level: "ok", message: `RAM type ${ram.ramType} matches the motherboard.` });
    }
    if (psu && (cpu || gpu)) {
      const need = estimatedDraw(build);
      if (psu.wattage < need) {
        issues.push({ level: "error", message: `Power supply is ${psu.wattage}W but this build needs about ${need}W (CPU ${cpu?.tdp || 65}W + GPU ${gpu?.tdp || 0}W + 150W headroom). It may shut down under load.` });
      } else {
        issues.push({ level: "ok", message: `Power supply ${psu.wattage}W covers the estimated ${need}W draw with headroom.` });
      }
    }
    if (mb && pcCase && mb.formFactor && pcCase.formFactors && pcCase.formFactors.length > 0 && !pcCase.formFactors.includes(mb.formFactor)) {
      issues.push({ level: "error", message: `Motherboard is ${mb.formFactor} but the case only fits ${pcCase.formFactors.join("/")}.` });
    }
    const isTray = cpu && (cpu.tray || /\btray\b/i.test(cpu.name || ""));
    if (isTray && !cooler) {
      issues.push({ level: "warn", message: "Tray CPU: no cooler included in the box. Add a CPU cooler (its price is not in the total yet)." });
    } else if (isTray && cooler) {
      issues.push({ level: "ok", message: "Tray CPU with a separate cooler included in the total." });
    } else if (cpu && cpu.coolerIncluded === true && !cooler) {
      issues.push({ level: "ok", message: "Boxed CPU: stock cooler included, no separate cooler needed." });
    }
    if (cooler && cpu && cooler.sockets && cooler.sockets.length
        && cpu.socket && !cooler.sockets.includes(cpu.socket)) {
      issues.push({ level: "error", message: `Cooler supports ${cooler.sockets.join("/")} but the CPU socket is ${cpu.socket}. It will not mount.` });
    } else if (cooler && cpu && (!cooler.sockets || !cooler.sockets.length)) {
      issues.push({ level: "warn", message: `Cooler socket support unknown from the listing: confirm it fits ${cpu.socket || "your CPU"} before buying.` });
    }
    if (ram) {
      if (ram.buyTwo) {
        issues.push({ level: "ok", message: `RAM is 2× identical sticks (buy 2 of the same listing): ${ram.capacityGB}GB total, dual-channel. Price shown covers both sticks.` });
      } else if (ram.dualChannel || (ram.sticks || 1) >= 2) {
        issues.push({ level: "ok", message: `RAM is a ${ram.sticks || 2}-stick dual-channel kit (${ram.capacityGB}GB total).` });
      } else {
        issues.push({ level: "warn", message: `RAM is a single stick (${ram.capacityGB}GB, single-channel). A 2-stick kit of the same total is faster, especially for gaming and integrated graphics.` });
      }
    }
    if (mb && pcCase && (!pcCase.formFactors || pcCase.formFactors.length === 0)) {
      issues.push({ level: "warn", message: "Case size unknown from the store listing: check the case fits a " + (mb.formFactor || "") + " motherboard before buying." });
    }
    if (build.monitor) {
      const m = build.monitor;
      const spec = [m.sizeInches ? `${m.sizeInches}"` : null,
        m.resolution, m.refreshHz ? `${m.refreshHz}Hz` : null, m.panel]
        .filter(Boolean).join(" ");
      issues.push({ level: "ok", message: `Monitor included in the budget${spec ? ` (${spec}, from the store listing)` : ""}. Keyboard, mouse and speakers are not included.` });
      if (!m.refreshHz) issues.push({ level: "warn", message: "Monitor refresh rate is not stated in the store listing: confirm it on the store page, especially for gaming." });
    }
    if (gpu && gpu.lengthMm && pcCase && pcCase.maxGpuMm && gpu.lengthMm > pcCase.maxGpuMm) {
      issues.push({ level: "warn", message: `GPU is about ${gpu.lengthMm}mm long; check the case clearance (listed max ${pcCase.maxGpuMm}mm) before buying.` });
    }
    return issues;
  }

  const isCompatible = (build) => !checkCompatibility(build).some((i) => i.level === "error");

  // Fast partial check for search pruning (no message building).
  function fastCompatible(b) {
    if (b.cpu && b.motherboard && b.cpu.socket !== b.motherboard.socket) return false;
    if (b.ram && b.motherboard && b.ram.ramType && b.motherboard.ramType
        && b.ram.ramType !== b.motherboard.ramType) return false;
    if (b.psu && (b.cpu || b.gpu) && b.psu.wattage < estimatedDraw(b)) return false;
    if (b.motherboard && b.case && b.case.formFactors?.length
        && !b.case.formFactors.includes(b.motherboard.formFactor)) return false;
    if (b.cooler && b.cpu && b.cooler.sockets?.length
        && !b.cooler.sockets.includes(b.cpu.socket)) return false;
    return true;
  }
  const SEARCH_ORDER = ["cpu", "motherboard", "ram", "gpu", "cooler", "psu", "ssd", "case"];
  const totalPrice = (build) => CATEGORIES.reduce((s, c) => s + (build[c]?.price || 0), 0)
    + (build.monitor?.price || 0);

  // Dual-channel without a kit listing: two identical single sticks of the
  // same SKU from the same store are a real dual-channel setup. Derive a
  // "buy 2" option per available 8/16GB single stick, priced at 2x the
  // listing so totals/delivery/single-store math just work. Real kits stay
  // preferred via a small score penalty on derived options (partScore).
  function expandRamOptions(products) {
    const derived = [];
    const existing = new Set(products.map((p) => p.id));
    for (const p of products) {
      if (p.category !== "ram" || p.inStock === false || p.suspicious || p.buyTwo) continue;
      if (existing.has(`2x:${p.id}`)) continue; // idempotent
      if ((p.sticks || 1) !== 1 || p.dualChannel) continue;
      if (![8, 16].includes(p.capacityGB)) continue;
      derived.push({ ...p,
        id: `2x:${p.id}`, name: `2× ${p.name}`, price: p.price * 2,
        ...(p.oldPrice ? { oldPrice: p.oldPrice * 2 } : {}),
        ...(p.prevPrice ? { prevPrice: p.prevPrice * 2 } : {}),
        unitPrice: p.price, quantity: 2, buyTwo: true,
        sticks: 2, dualChannel: true, capacityGB: p.capacityGB * 2,
        perf: (p.perf || 30) + 8, modelKey: `${p.modelKey || p.id}-2x` });
    }
    return [...products, ...derived];
  }

  // Use-case balance: weights decide where the budget goes.
  const USE_CASES = {
    gaming: { label: "Gaming", gpuOptional: false,
      weights: { cpu: 1.3, motherboard: 0.3, ram: 0.8, gpu: 2.4, ssd: 0.7, psu: 0.3, case: 0.2, cooler: 0.1, monitor: 1.2 },
      explain: "Gaming puts the biggest share into the graphics card (it decides FPS), then a CPU fast enough not to bottleneck it, 16GB RAM and a fast NVMe for loading. Case and motherboard stay basic." },
    editing: { label: "Video editing", gpuOptional: true,
      weights: { cpu: 2.4, motherboard: 0.4, ram: 1.8, gpu: 1.3, ssd: 1.6, psu: 0.3, case: 0.2, cooler: 0.1, monitor: 0.8 },
      explain: "Video editing puts the budget into CPU cores (render/export speed), 32GB RAM (timeline + previews without swapping) and large fast NVMe storage for footage. The GPU only accelerates some effects, so it comes second." },
    coding: { label: "Coding", gpuOptional: true,
      weights: { cpu: 2.0, motherboard: 0.4, ram: 1.6, gpu: 0.1, ssd: 1.4, psu: 0.3, case: 0.2, cooler: 0.1, monitor: 0.8 },
      explain: "Coding puts the budget into CPU (compiles, containers, emulators), 32GB RAM (IDE + browser + Docker at once) and a fast NVMe. Integrated graphics are fine, so almost nothing goes to a GPU." },
    office: { label: "Office / general", gpuOptional: true, costPenalty: 0.06,
      weights: { cpu: 1.0, motherboard: 0.3, ram: 0.9, gpu: 0.05, ssd: 1.2, psu: 0.3, case: 0.2, cooler: 0.1, monitor: 0.5 },
      explain: "Office/general keeps total cost low: a modest CPU, 16GB RAM so multitasking stays smooth, and an NVMe SSD instead of a hard drive (the single biggest speed feel). No gaming GPU needed." },
  };

  // Share-link params are attacker-craftable: clamp budget to a finite
  // sane range and allowlist use by own key only (__proto__/constructor
  // must not pass a plain-object lookup).
  function parseShareParams(search) {
    const q = new URLSearchParams(search || "");
    const raw = Number(q.get("budget"));
    const budget = Number.isFinite(raw) ? Math.min(50000, Math.max(0, raw)) : 0;
    const use = q.get("use");
    return { budget, use: Object.hasOwn(USE_CASES, use) ? use : null,
             setup: q.get("setup") === "1" };
  }

  function partScore(cat, part, useCase) {
    if (!part) return 0;
    const uc = Object.hasOwn(USE_CASES, useCase) ? USE_CASES[useCase] : USE_CASES.gaming;
    let perf = part.perf || 30;
    if (cat === "ram" && (useCase === "gaming" || useCase === "office")) perf = Math.min(perf, 62); // 32GB barely helps gaming
    let score = perf * (uc.weights[cat] ?? 0.5);
    if (cat === "cpu" && (useCase === "editing" || useCase === "coding")) score += (part.cores || 4) * 6;
    if (cat === "ram") {
      const gb = part.capacityGB || 8;
      if ((useCase === "editing" || useCase === "coding") && gb >= 32) score += 70;
      if ((useCase === "gaming" || useCase === "office") && gb >= 16) score += 35;
      if (gb < 16) score -= 40;
      const dual = part.dualChannel || (part.sticks || 1) >= 2;
      // Gaming: dual-channel helps, but never outweigh a GPU tier (4060+single
      // beats 3050+dual for FPS). Editing/coding keep the full bonus.
      if (dual && useCase !== "office") score += useCase === "gaming" ? 20 : 45;
      if (part.buyTwo) score -= 5; // real kit preferred at equal perf/price
      if (!dual && useCase === "gaming") score -= 15;
      if (!dual && (useCase === "editing" || useCase === "coding")) score -= 35;
    }
    if (cat === "ssd" && (useCase === "editing") && (part.capacityGB || 0) >= 1000) score += 50;
    if (cat === "gpu" && useCase === "office") score -= 30;
    if (cat === "case" && (!part.formFactors || part.formFactors.length === 0)) score -= 15;
    return score;
  }
  const buildScore = (build, useCase) => {
    const uc = Object.hasOwn(USE_CASES, useCase) ? USE_CASES[useCase] : USE_CASES.gaming;
    let s = CATEGORIES.reduce((sum, c) => sum + (build[c] ? partScore(c, build[c], useCase) : 0), 0);
    if (uc.costPenalty) s -= totalPrice(build) * uc.costPenalty;
    return s;
  };

  // Exhaustive search with pruning over in-stock parts; dataset is small (~15/cat).
  function bestTower(products, budget, useCase) {
    flagSuspicious(products);
    products = expandRamOptions(products);
    const byCat = {};
    for (const c of CATEGORIES) {
      const avail = products.filter((p) => p.category === c && usable(p))
        .sort((a, b) => a.price - b.price);
      // Candidates: cheapest few + highest-performing few (deduped).
      const pick = (arr) => [...new Map(arr.map((p) => [p.id, p])).values()];
      let cand;
      if (c === "cooler") cand = [null, ...avail.slice(0, 4)];
      else if (["ssd", "psu", "case"].includes(c)) cand = avail.slice(0, 6);
      else {
        cand = [...avail.slice(0, 6),
          ...[...avail].sort((a, b) => (b.perf || 0) - (a.perf || 0)).slice(0, 4)];
        // Diversity that pruning must never lose: cheapest per socket,
        // cheapest iGPU CPU, cheapest RAM per type/capacity/dual-kit.
        const firstOf = (keyFn) => {
          const seen = new Set();
          for (const p of avail) { const k = keyFn(p);
            if (k && !seen.has(k)) { seen.add(k); cand.push(p); } }
        };
        if (c === "cpu") { firstOf((p) => p.socket); firstOf((p) => (p.igpu ? "igpu" : null)); }
        if (c === "motherboard") firstOf((p) => `${p.socket}/${p.ramType}`);
        if (c === "ram") firstOf((p) => `${p.ramType}/${p.capacityGB}/${p.buyTwo ? "2x" : p.dualChannel ? "kit" : "single"}`);
        cand = pick(cand);
      }
      if (c === "gpu" && Object.hasOwn(USE_CASES, useCase) && USE_CASES[useCase].gpuOptional) cand = [null, ...cand.slice(0, 6)];
      byCat[c] = cand;
    }
    if (CATEGORIES.some((c) => !byCat[c].length)) return null;
    // Score upper bound per suffix of the search order, for branch-and-bound.
    const maxScore = SEARCH_ORDER.map((c) =>
      Math.max(...byCat[c].map((p) => partScore(c, p, useCase))));
    const suffixBound = SEARCH_ORDER.map((_, i) =>
      maxScore.slice(i).reduce((a, b) => a + b, 0));
    let best = null;
    const build = {};
    function rec(idx, spent, score) {
      if (spent > budget) return;
      if (best && score + (suffixBound[idx] || 0) <= best.score) return;
      if (idx === SEARCH_ORDER.length) {
        if (!isCompatible(build)) return;
        if (!build.gpu && build.cpu && !build.cpu.igpu) return;
        if (build.cpu && (build.cpu.tray || /\btray\b/i.test(build.cpu.name || "")) && !build.cooler) return;
        if (!best || score > best.score) best = { build: { ...build }, total: spent, score };
        return;
      }
      const cat = SEARCH_ORDER[idx];
      for (const part of byCat[cat]) {
        build[cat] = part;
        if (fastCompatible(build)) {
          rec(idx + 1, spent + (part?.price || 0), score + partScore(cat, part, useCase));
        }
      }
      delete build[cat];
    }
    rec(0, 0, 0);
    return best;
  }

  // Complete-setup mode: monitor is an optional extra inside the same
  // budget, never part of the tower search. Candidates are the cheapest
  // usable monitors plus the highest-performing few; each is paired with
  // the best tower that fits what is left. Out-of-stock / en arrivage /
  // quarantined monitors are excluded exactly like tower parts.
  function monitorCandidates(products) {
    const avail = products.filter((p) => p.category === "monitor" && usable(p))
      .sort((a, b) => a.price - b.price);
    const cand = [...avail.slice(0, 6),
      ...[...avail].sort((a, b) => (b.perf || 0) - (a.perf || 0)).slice(0, 4)];
    return [...new Map(cand.map((p) => [p.id, p])).values()];
  }
  function bestBuild(products, budget, useCase, opts) {
    if (!opts?.includeMonitor) return bestTower(products, budget, useCase);
    flagSuspicious(products);
    let best = null;
    for (const monitor of monitorCandidates(products)) {
      if (monitor.price >= budget) continue;
      const tower = bestTower(products, budget - monitor.price, useCase);
      if (!tower) continue;
      const score = tower.score + partScore("monitor", monitor, useCase);
      if (!best || score > best.score) {
        best = { build: { ...tower.build, monitor },
                 total: tower.total + monitor.price, score };
      }
    }
    return best;
  }

  // Same-model alternatives only for categories whose modelKey truly
  // identifies the same product across stores (CPU/GPU/motherboard).
  function alternativesFor(products, part) {
    if (!part || !SAME_MODEL_CATS.has(part.category)) return [];
    flagSuspicious(products);
    return products.filter((p) => p.category === part.category
      && p.modelKey === part.modelKey && p.id !== part.id
      && usable(p))
      .sort((a, b) => a.price - b.price);
  }
  function cheapestFor(products, part) {
    const alts = alternativesFor(products, part);
    return alts.length && alts[0].price < part.price ? alts[0] : part;
  }

  // Cheapest compatible build for a use case, ignoring budget (for the
  // "no build fits, cheapest possible is X" message). Branch-and-bound.
  function cheapestTower(products, useCase) {
    flagSuspicious(products);
    products = expandRamOptions(products);
    const byCat = {};
    for (const c of CATEGORIES) {
      byCat[c] = products.filter((p) => p.category === c && usable(p))
        .sort((a, b) => a.price - b.price);
      if (c === "gpu" && Object.hasOwn(USE_CASES, useCase) && USE_CASES[useCase].gpuOptional) byCat[c] = [null, ...byCat[c]];
      if (c === "cooler") byCat[c] = [null, ...byCat[c].slice(0, 8)];
    }
    const minRest = SEARCH_ORDER.map((_, i) =>
      SEARCH_ORDER.slice(i).reduce((sum, c) => sum + (byCat[c][0]?.price || 0), 0));
    let best = null;
    const build = {};
    (function rec(idx, spent) {
      if (best && spent + (minRest[idx] || 0) >= best.total) return;
      if (idx === SEARCH_ORDER.length) {
        if (!isCompatible(build)) return;
        if (!build.gpu && build.cpu && !build.cpu.igpu) return;
        if (build.cpu && (build.cpu.tray || /\btray\b/i.test(build.cpu.name || "")) && !build.cooler) return;
        best = { build: { ...build }, total: spent };
        return;
      }
      const cat = SEARCH_ORDER[idx];
      for (const part of byCat[cat]) {
        if (best && spent + (part?.price || 0) + (minRest[idx + 1] || 0) >= best.total) {
          if (part) continue; else break;
        }
        build[cat] = part;
        if (fastCompatible(build)) rec(idx + 1, spent + (part?.price || 0));
      }
      delete build[cat];
    })(0, 0);
    return best;
  }

  function cheapestBuild(products, useCase, opts) {
    const tower = cheapestTower(products, useCase);
    if (!opts?.includeMonitor) return tower;
    if (!tower) return null;
    flagSuspicious(products);
    const monitor = monitorCandidates(products)
      .sort((a, b) => a.price - b.price)[0];
    if (!monitor) return null;
    return { build: { ...tower.build, monitor },
             total: tower.total + monitor.price };
  }

  // Purchasing options: cheapest split (given build) vs cheapest
  // single-store builds, each with estimated delivery per store.
  function optionTotals(build) {
    const byStore = {};
    for (const c of [...CATEGORIES, "monitor"]) {
      const part = build[c];
      if (part) byStore[part.store] = (byStore[part.store] || 0) + part.price;
    }
    const stores = Object.keys(byStore);
    const delivery = stores.reduce((sum, st) => sum + deliveryFor(st, byStore[st]), 0);
    const parts = totalPrice(build);
    return { build, parts, delivery, grand: parts + delivery,
             stores, storeCount: stores.length, byStore };
  }

  function purchasingOptions(products, budget, useCase, splitResult, opts) {
    flagSuspicious(products);
    const options = [];
    if (splitResult) options.push({ kind: "split", label: "Cheapest split across stores",
                                    ...optionTotals(splitResult.build) });
    const storeNames = [...new Set(products.map((p) => p.store))].sort();
    const unavailable = [];
    for (const store of storeNames) {
      const mine = products.filter((p) => p.store === store);
      const missing = CATEGORIES.filter((c) => c !== "gpu" && c !== "cooler"
        && !mine.some((p) => p.category === c && usable(p)));
      if (opts?.includeMonitor
          && !mine.some((p) => p.category === "monitor" && usable(p))) missing.push("monitor");
      const r = bestBuild(mine, budget, useCase, opts);
      if (r) {
        options.push({ kind: "single", store, label: `All from ${store}`,
                       ...optionTotals(r.build) });
      } else {
        const min = cheapestBuild(mine, useCase, opts);
        unavailable.push({ store,
          reason: missing.length ? `no ${missing.join("/")} listed`
            : min ? `cheapest complete build there is ~${Math.round(min.total)} DT (over budget)`
            : "no compatible complete build from listed parts" });
      }
    }
    options.sort((a, b) => a.grand - b.grand);
    return { options, unavailable };
  }

  // Limited-deal info for one part, honest about what is known:
  // promo with published dates > promo without end date > tracked
  // price drop since a scrape date > nothing (listed-since lives in
  // the confidence breakdown, not as a badge on every card).
  function dealInfo(p) {
    if (!p) return null;
    const pct = p.oldPrice && p.oldPrice > p.price
      ? Math.round((1 - p.price / p.oldPrice) * 100) : null;
    if (p.promo || pct) {
      let when;
      if (p.promoStart && p.promoEnd) when = `from ${p.promoStart} to ${p.promoEnd}`;
      else if (p.promoEnd) when = `until ${p.promoEnd}`;
      else if (p.promoStart) when = `since ${p.promoStart} · no end date published by the store`;
      else when = "no end date published by the store";
      return { kind: "promo", pct, oldPrice: p.oldPrice || null,
        start: p.promoStart || null, end: p.promoEnd || null,
        label: `🏷️ Promo${pct ? ` -${pct}%` : ""}${p.oldPrice ? ` (was ${Math.round(p.oldPrice)} DT)` : ""} · ${when}` };
    }
    if (p.prevPrice && p.price < p.prevPrice && p.priceChangedAt) {
      const dropPct = Math.round((1 - p.price / p.prevPrice) * 100);
      return { kind: "drop", pct: dropPct, oldPrice: p.prevPrice,
        start: p.priceChangedAt, end: null,
        label: `📉 Price drop -${dropPct}% since ${p.priceChangedAt} (was ${Math.round(p.prevPrice)} DT in our previous check)` };
    }
    return null;
  }

  // Purchase-confidence breakdown: what is actually verified vs estimated
  // for one build. Honest labels only, no fake precision.
  function confidence(build, fetchedAt) {
    const parts = [...CATEGORIES, "monitor"].map((c) => build[c]).filter(Boolean);
    const confirmed = parts.filter((p) => p.inStock === true).length;
    const unknown = parts.filter((p) => p.inStock !== true && p.inStock !== false).length;
    const out = parts.filter((p) => p.inStock === false).length;
    const totals = optionTotals(build);
    const deliveryRows = totals.stores.map((store) => {
      const rule = DELIVERY[store] || { fee: 8, freeAbove: null, verified: false };
      const fee = deliveryFor(store, totals.byStore[store]);
      return { store, fee, verified: !!rule.verified,
        detail: fee === 0 && rule.freeAbove
          ? `free (published rule: free from ${rule.freeAbove} DT, order is ${Math.round(totals.byStore[store])} DT)`
          : rule.verified ? `${fee} DT (published fee)` : `${fee} DT (estimate, fee not published)` };
    });
    const rows = [
      { label: "Component prices", status: "listed",
        detail: `${parts.length} store listings fetched ${fetchedAt || "on an unknown date"} — prices can move; confirm on the store page` },
      { label: "Stock availability", status: unknown || out ? "partially confirmed" : "confirmed",
        detail: `${confirmed} of ${parts.length} confirmed in stock, ${unknown} unknown`
          + (out ? `, ${out} listed out of stock` : "; out-of-stock listings were excluded from the search") },
      { label: "Delivery", status: deliveryRows.every((d) => d.verified) ? "published rules" : "partly estimated",
        detail: deliveryRows.map((d) => `${d.store}: ${d.detail}`).join("; ") },
      (() => {
        const deals = parts.map((p) => ({ p, d: dealInfo(p) })).filter((x) => x.d);
        const expiring = deals.filter((x) => x.d.end);
        const listed = parts.map((p) => p.firstSeen).filter(Boolean).sort();
        return { label: "Deals & listing dates",
          status: expiring.length ? "limited deal in build"
            : deals.length ? "promo/drop, no published end" : "no limited deals",
          detail: (deals.length
              ? deals.map((x) => `${shortName(x.p.name)}: ${x.d.label.replace(/^\S+ /, "")}`).join("; ")
              : "no promo or tracked price drop among these parts")
            + (listed.length ? ` · parts first seen in our checks ${listed[0]}${listed[listed.length - 1] !== listed[0] ? ` – ${listed[listed.length - 1]}` : ""}` : "") };
      })(),
      { label: "Final checkout total", status: "not confirmed",
        detail: `${Math.round(totals.grand)} DT estimated (parts ${Math.round(totals.parts)} + delivery ${Math.round(totals.delivery)}) — confirm price, stock and delivery with the store before paying` },
    ];
    return { rows, parts: parts.length, confirmed, unknown, out,
             deliveryRows, totals };
  }

  const api = { VERSION, CATEGORIES, USE_CASES, SAME_MODEL_CATS, esc, shortName, checkCompatibility, isCompatible, totalPrice, bestBuild, cheapestBuild, cheapestFor, alternativesFor, estimatedDraw, DELIVERY, deliveryFor, optionTotals, purchasingOptions, expandRamOptions, confidence, dealInfo, partScore, safeUrl, STORE_HOSTS, flagSuspicious, parseShareParams, monitorCandidates };
  if (typeof module !== "undefined") module.exports = api;
  root.PCBuildTN = api;
})(typeof window !== "undefined" ? window : globalThis);
