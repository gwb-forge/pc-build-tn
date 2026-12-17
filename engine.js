// PC Build TN compatibility + optimizer engine. Works in browser and Node.
(function (root) {
  const CATEGORIES = ["cpu", "motherboard", "ram", "gpu", "ssd", "psu", "case"];
  // Categories where modelKey truly identifies the same model across stores.
  // RAM/SSD/PSU/case keys are per-listing slugs: never claim "same model".
  const SAME_MODEL_CATS = new Set(["cpu", "gpu", "motherboard"]);

  // Escape store-provided strings before any innerHTML interpolation.
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // Short display name: strip French store-title prefixes.
  function shortName(name) {
    return String(name || "")
      .replace(/^(processeur( de bureau)?|carte (mère|mere|méther|graphique|graphique gaming)|barrette (mémoire|memoire)( gaming)?|bo[iî]tier( gaming| gamer)?|disque dur ssd|ssd|alimentation( pc)?|mémoire|memoire)\s+/i, "")
      .replace(/^(gaming|gamer)\s+/i, "")
      .trim() || String(name || "");
  }

  function estimatedDraw(build) {
    return (build.cpu?.tdp || 65) + (build.gpu?.tdp || 0) + 150;
  }

  // Returns list of {level:'error'|'warn'|'ok', message}
  function checkCompatibility(build) {
    const issues = [];
    const { cpu, motherboard: mb, ram, gpu, psu, case: pcCase } = build;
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
    if (cpu && /\btray\b/i.test(cpu.name || "")) {
      issues.push({ level: "warn", message: "Tray CPU: no cooler included in the box. Budget about 80-150 DT extra for a CPU cooler." });
    }
    if (mb && pcCase && (!pcCase.formFactors || pcCase.formFactors.length === 0)) {
      issues.push({ level: "warn", message: "Case size unknown from the store listing: check the case fits a " + (mb.formFactor || "") + " motherboard before buying." });
    }
    if (gpu && gpu.lengthMm && pcCase && pcCase.maxGpuMm && gpu.lengthMm > pcCase.maxGpuMm) {
      issues.push({ level: "warn", message: `GPU is about ${gpu.lengthMm}mm long; check the case clearance (listed max ${pcCase.maxGpuMm}mm) before buying.` });
    }
    return issues;
  }

  const isCompatible = (build) => !checkCompatibility(build).some((i) => i.level === "error");
  const totalPrice = (build) => CATEGORIES.reduce((s, c) => s + (build[c]?.price || 0), 0);

  // Use-case balance: weights decide where the budget goes.
  const USE_CASES = {
    gaming: { label: "Gaming", gpuOptional: false,
      weights: { cpu: 1.3, motherboard: 0.3, ram: 0.8, gpu: 2.4, ssd: 0.7, psu: 0.3, case: 0.2 },
      explain: "Gaming puts the biggest share into the graphics card (it decides FPS), then a CPU fast enough not to bottleneck it, 16GB RAM and a fast NVMe for loading. Case and motherboard stay basic." },
    editing: { label: "Video editing", gpuOptional: true,
      weights: { cpu: 2.4, motherboard: 0.4, ram: 1.8, gpu: 1.3, ssd: 1.6, psu: 0.3, case: 0.2 },
      explain: "Video editing puts the budget into CPU cores (render/export speed), 32GB RAM (timeline + previews without swapping) and large fast NVMe storage for footage. The GPU only accelerates some effects, so it comes second." },
    coding: { label: "Coding", gpuOptional: true,
      weights: { cpu: 2.0, motherboard: 0.4, ram: 1.6, gpu: 0.1, ssd: 1.4, psu: 0.3, case: 0.2 },
      explain: "Coding puts the budget into CPU (compiles, containers, emulators), 32GB RAM (IDE + browser + Docker at once) and a fast NVMe. Integrated graphics are fine, so almost nothing goes to a GPU." },
    office: { label: "Office / general", gpuOptional: true, costPenalty: 0.06,
      weights: { cpu: 1.0, motherboard: 0.3, ram: 0.9, gpu: 0.05, ssd: 1.2, psu: 0.3, case: 0.2 },
      explain: "Office/general keeps total cost low: a modest CPU, 16GB RAM so multitasking stays smooth, and an NVMe SSD instead of a hard drive (the single biggest speed feel). No gaming GPU needed." },
  };

  function partScore(cat, part, useCase) {
    const uc = USE_CASES[useCase] || USE_CASES.gaming;
    let perf = part.perf || 30;
    if (cat === "ram" && (useCase === "gaming" || useCase === "office")) perf = Math.min(perf, 62); // 32GB barely helps gaming
    let score = perf * (uc.weights[cat] ?? 0.5);
    if (cat === "cpu" && (useCase === "editing" || useCase === "coding")) score += (part.cores || 4) * 6;
    if (cat === "ram") {
      const gb = part.capacityGB || 8;
      if ((useCase === "editing" || useCase === "coding") && gb >= 32) score += 70;
      if ((useCase === "gaming" || useCase === "office") && gb >= 16) score += 35;
      if (gb < 16) score -= 40;
    }
    if (cat === "ssd" && (useCase === "editing") && (part.capacityGB || 0) >= 1000) score += 50;
    if (cat === "gpu" && useCase === "office") score -= 30;
    if (cat === "case" && (!part.formFactors || part.formFactors.length === 0)) score -= 15;
    return score;
  }
  const buildScore = (build, useCase) => {
    const uc = USE_CASES[useCase] || USE_CASES.gaming;
    let s = CATEGORIES.reduce((sum, c) => sum + (build[c] ? partScore(c, build[c], useCase) : 0), 0);
    if (uc.costPenalty) s -= totalPrice(build) * uc.costPenalty;
    return s;
  };

  // Exhaustive search with pruning over in-stock parts; dataset is small (~15/cat).
  function bestBuild(products, budget, useCase) {
    const byCat = {};
    for (const c of CATEGORIES) {
      byCat[c] = products.filter((p) => p.category === c && p.inStock !== false)
        .sort((a, b) => a.price - b.price);
      if (c === "gpu" && (USE_CASES[useCase]?.gpuOptional)) byCat[c] = [null, ...byCat[c].slice(0, 6)];
      else byCat[c] = byCat[c].slice(0, 12);
    }
    let best = null;
    const build = {};
    function rec(idx, spent) {
      if (spent > budget) return;
      if (idx === CATEGORIES.length) {
        if (!isCompatible(build)) return;
        if (!build.gpu && build.cpu && !build.cpu.igpu) return;
        const score = buildScore(build, useCase);
        if (!best || score > best.score || (score === best.score && spent < best.total)) {
          best = { build: { ...build }, total: spent, score: Math.round(score) };
        }
        return;
      }
      const cat = CATEGORIES[idx];
      for (const part of byCat[cat]) {
        build[cat] = part;
        // early prune obvious mismatches
        const partial = {};
        for (let i = 0; i <= idx; i++) partial[CATEGORIES[i]] = build[CATEGORIES[i]];
        if (isCompatible(partial)) rec(idx + 1, spent + (part?.price || 0));
      }
      delete build[cat];
    }
    rec(0, 0);
    return best;
  }

  // Cheapest listing of the SAME model (only cpu/gpu/motherboard keys
  // identify a model; other categories return the part itself).
  function cheapestFor(products, part) {
    if (!part?.modelKey || !SAME_MODEL_CATS.has(part.category)) return part;
    const same = products.filter((p) => p.category === part.category
      && p.modelKey === part.modelKey && p.inStock !== false);
    return same.sort((a, b) => a.price - b.price)[0] || part;
  }

  // Other stores' offers for the same model, cheapest first (excl. itself).
  function alternativesFor(products, part) {
    if (!part?.modelKey || !SAME_MODEL_CATS.has(part.category)) return [];
    return products.filter((p) => p.category === part.category
      && p.modelKey === part.modelKey && p.id !== part.id && p.inStock !== false)
      .sort((a, b) => a.price - b.price);
  }

  // Cheapest compatible build for a use case, ignoring budget (for the
  // "no build fits, cheapest possible is X" message). Branch-and-bound.
  function cheapestBuild(products, useCase) {
    const byCat = {};
    for (const c of CATEGORIES) {
      byCat[c] = products.filter((p) => p.category === c && p.inStock !== false)
        .sort((a, b) => a.price - b.price);
      if (c === "gpu" && USE_CASES[useCase]?.gpuOptional) byCat[c] = [null, ...byCat[c]];
    }
    const minRest = CATEGORIES.map((_, i) =>
      CATEGORIES.slice(i).reduce((sum, c) => sum + (byCat[c][0]?.price || 0), 0));
    let best = null;
    const build = {};
    (function rec(idx, spent) {
      if (best && spent + (minRest[idx] || 0) >= best.total) return;
      if (idx === CATEGORIES.length) {
        if (!isCompatible(build)) return;
        if (!build.gpu && build.cpu && !build.cpu.igpu) return;
        best = { build: { ...build }, total: spent };
        return;
      }
      const cat = CATEGORIES[idx];
      for (const part of byCat[cat]) {
        if (best && spent + (part?.price || 0) + (minRest[idx + 1] || 0) >= best.total) {
          if (part) continue; else break;
        }
        build[cat] = part;
        const partial = {};
        for (let i = 0; i <= idx; i++) partial[CATEGORIES[i]] = build[CATEGORIES[i]];
        if (isCompatible(partial)) rec(idx + 1, spent + (part?.price || 0));
      }
      delete build[cat];
    })(0, 0);
    return best;
  }

  const api = { CATEGORIES, USE_CASES, SAME_MODEL_CATS, esc, shortName, checkCompatibility, isCompatible, totalPrice, bestBuild, cheapestBuild, cheapestFor, alternativesFor, estimatedDraw };
  if (typeof module !== "undefined") module.exports = api;
  root.PCBuildTN = api;
})(typeof window !== "undefined" ? window : globalThis);
