(function () {
  "use strict";

  // 1. Accessible Tabs + hidden="until-found" beforematch synchronization
  const shell = document.querySelector(".tabs-shell");
  const tablist = shell ? shell.querySelector('[role="tablist"]') : null;
  const tabs = tablist ? Array.from(tablist.querySelectorAll('[role="tab"]')) : [];
  const panels = shell ? Array.from(shell.querySelectorAll('[role="tabpanel"]')) : [];

  function activateTab(targetTab, focusTab) {
    if (!targetTab) return;
    tabs.forEach(function (tab, idx) {
      const selected = tab === targetTab;
      tab.setAttribute("aria-selected", selected ? "true" : "false");
      if (selected) {
        tab.setAttribute("focusgroupstart", "");
      } else {
        tab.removeAttribute("focusgroupstart");
      }
      const panel = panels[idx];
      if (panel) {
        if (selected) {
          panel.removeAttribute("hidden");
          panel.setAttribute("tabindex", "0");
        } else {
          panel.setAttribute("hidden", "until-found");
          panel.removeAttribute("tabindex");
        }
      }
    });
    targetTab.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (focusTab) {
      targetTab.focus();
    }
  }

  tabs.forEach(function (tab, idx) {
    tab.addEventListener("click", function () {
      activateTab(tab, false);
    });
    tab.addEventListener("keydown", function (ev) {
      let nextIdx = null;
      if (ev.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
      else if (ev.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (ev.key === "Home") nextIdx = 0;
      else if (ev.key === "End") nextIdx = tabs.length - 1;
      if (nextIdx !== null) {
        ev.preventDefault();
        activateTab(tabs[nextIdx], true);
      }
    });
  });

  if (shell) {
    shell.addEventListener("beforematch", function (ev) {
      const matchedPanel = ev.target && ev.target.closest ? ev.target.closest('[role="tabpanel"]') : null;
      if (!matchedPanel) return;
      const idx = panels.indexOf(matchedPanel);
      if (idx >= 0 && tabs[idx]) {
        activateTab(tabs[idx], false);
      }
    });
  }

  // Fallback for browsers without native beforematch (e.g. Safari)
  if (!("onbeforematch" in HTMLElement.prototype)) {
    const hashId = window.location.hash ? window.location.hash.slice(1) : "";
    if (hashId) {
      const idx = panels.findIndex(function (p) { return p.id === hashId; });
      if (idx >= 0 && tabs[idx]) activateTab(tabs[idx], false);
    }
  }

  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (_) {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  function copyWithNote(text, statusEl, label) {
    if (!statusEl) return;
    const done = function () {
      statusEl.textContent = "Copied " + label + ".";
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () {
        statusEl.textContent = fallbackCopy(text) ? "Copied " + label + "." : "Clipboard permission declined.";
      });
      return;
    }
    statusEl.textContent = fallbackCopy(text) ? "Copied " + label + "." : "Copy manually from box above.";
  }

  // 2. Tab 1: Academic De-AI & Numeric Conservation Linter (pure DOM nodes, zero innerHTML)
  const CLICHE_RULES = [
    { re: /\bdelve(?:s|d|ing)?\s+into\b/gi, tip: "Use 'examine', 'test', or 'analyze'." },
    { re: /\bintricate\s+tapestry\b|\btapestry\b/gi, tip: "Replace vague metaphor with concrete mechanism." },
    { re: /\btestament\s+to\b|\bunderscores?\s+the\s+(?:importance|significance)\b/gi, tip: "Delete filler emphasis; cite effect size." },
    { re: /\bpaving\s+the\s+way\s+for\b|\bbridges?\s+the\s+gap\s+between\b/gi, tip: "State the concrete downstream experiment." },
    { re: /\bgroundbreaking\b|\bparadigm\s+shift\b|\bunprecedented\b|\bpivotal\b|\bparamount\b/gi, tip: "Trim promotional superlative." },
    { re: /\bever-evolving\s+landscape\b|\b(?:dynamic|complex)\s+landscape\b|\brealm\s+of\b/gi, tip: "Name the specific subfield directly." },
    { re: /\bcrucial\s+role\b|\bmultifaceted\b|\bmyriad\b|\bholistic\s+approach\b|\bgame-?changer\b/gi, tip: "Quantify the mechanism instead." },
    { re: /\bshed(?:s|ding)?\s+light\s+on\b|\bfoster(?:s|ed|ing)?\b|\bleverage(?:s|d|ing)?\b/gi, tip: "Prefer precise verbs ('clarify', 'use')." },
    { re: /\bit\s+is\s+worth\s+noting\s+that\b|\bin\s+conclusion,\s+our\s+study\b/gi, tip: "Cut throat-clearing transition." },
    { re: /\bmeticulous(?:ly)?\b|\bseamless(?:ly)?\b|\brobust\s+framework\b/gi, tip: "State validation criteria explicitly." }
  ];
  const PLACEHOLDER_RE = /\b(?:TODO|TBD|FIXME|XXX)\b|\[(?:insert|citation\s+needed|placeholder)[^\]]*\]/gi;
  const NUMBER_RE = /\b\d+(?:\.\d+)?%?(?:\s*[±×x]\s*\d+(?:\.\d+)?)?/g;

  const deaiInput = document.getElementById("deai-input");
  const deaiHighlight = document.getElementById("deai-highlight");
  const deaiFindings = document.getElementById("deai-findings");
  const deaiStatus = document.getElementById("deai-status");
  const statCliches = document.getElementById("stat-cliches");
  const statPlaceholders = document.getElementById("stat-placeholders");
  const statNumbers = document.getElementById("stat-numbers");

  let baselineNumbers = null;

  function extractNumbers(text) {
    return (text.match(NUMBER_RE) || []).slice().sort();
  }

  function runDeaiScan() {
    if (!deaiInput) return;
    const text = deaiInput.value || "";
    const nums = extractNumbers(text);
    statNumbers.textContent = String(nums.length);

    const spans = [];
    const notes = [];
    let clicheCount = 0;
    let placeholderCount = 0;

    CLICHE_RULES.forEach(function (rule) {
      const re = new RegExp(rule.re.source, "gi");
      let m;
      while ((m = re.exec(text)) !== null) {
        clicheCount += 1;
        spans.push({ start: m.index, end: m.index + m[0].length, kind: "hit-cliche" });
        notes.push({ text: m[0], kind: "Cliché", tip: rule.tip });
      }
    });

    const pRe = new RegExp(PLACEHOLDER_RE.source, "gi");
    let pm;
    while ((pm = pRe.exec(text)) !== null) {
      placeholderCount += 1;
      spans.push({ start: pm.index, end: pm.index + pm[0].length, kind: "hit-placeholder" });
      notes.push({ text: pm[0], kind: "Placeholder", tip: "Resolve or replace before submission." });
    }

    statCliches.textContent = String(clicheCount);
    statPlaceholders.textContent = String(placeholderCount);

    spans.sort(function (a, b) { return a.start - b.start || b.end - a.end; });
    deaiHighlight.textContent = "";
    if (!text) {
      deaiHighlight.appendChild(document.createTextNode("Paste text to highlight flagged clichés and placeholders safely."));
    } else {
      let cursor = 0;
      spans.forEach(function (sp) {
        if (sp.start < cursor) return;
        if (sp.start > cursor) {
          deaiHighlight.appendChild(document.createTextNode(text.slice(cursor, sp.start)));
        }
        const mark = document.createElement("mark");
        mark.className = sp.kind;
        mark.textContent = text.slice(sp.start, sp.end);
        deaiHighlight.appendChild(mark);
        cursor = sp.end;
      });
      if (cursor < text.length) {
        deaiHighlight.appendChild(document.createTextNode(text.slice(cursor)));
      }
    }

    deaiFindings.textContent = "";
    notes.slice(0, 12).forEach(function (item) {
      const li = document.createElement("li");
      const strong = document.createElement("strong");
      strong.textContent = "[" + item.kind + "] '" + item.text + "'";
      li.appendChild(strong);
      li.appendChild(document.createTextNode(" — " + item.tip));
      deaiFindings.appendChild(li);
    });

    if (baselineNumbers !== null && text.trim()) {
      const same = baselineNumbers.length === nums.length && baselineNumbers.every(function (v, i) { return v === nums[i]; });
      if (same) {
        deaiStatus.textContent = "Numeric guard PASS: all " + nums.length + " numeric values preserved.";
      } else if (baselineNumbers.length === nums.length) {
        deaiStatus.textContent = "Numeric guard ALERT: value mismatch detected while preserving count (" + nums.length + " tokens).";
      } else {
        deaiStatus.textContent = "Numeric guard ALERT: baseline had " + baselineNumbers.length + " numbers, current text has " + nums.length + ".";
      }
    }
  }

  const SAMPLE_ABSTRACT =
    "In the ever-evolving landscape of clinical AI, our groundbreaking study delves into an intricate tapestry of multimodal biomarkers (n = 412, AUROC = 0.914, p < 0.001). " +
    "It is worth noting that these findings underscore the crucial role of calibration, paving the way for [insert validation cohort]. TODO: verify hazard ratio 0.77 (95% CI 0.65-0.91).";

  if (deaiInput) {
    deaiInput.addEventListener("input", runDeaiScan);
    document.getElementById("btn-load-sample").addEventListener("click", function () {
      deaiInput.value = SAMPLE_ABSTRACT;
      baselineNumbers = null;
      deaiStatus.textContent = "Loaded sample abstract. Click 'Save Numeric Baseline' before editing.";
      runDeaiScan();
    });
    document.getElementById("btn-save-baseline").addEventListener("click", function () {
      baselineNumbers = extractNumbers(deaiInput.value || "");
      deaiStatus.textContent = "Saved baseline (" + baselineNumbers.length + " numeric tokens locked). Edit text above to verify conservation.";
      runDeaiScan();
    });
    document.getElementById("btn-copy-audit").addEventListener("click", function () {
      const lines = [
        "Alcyone Manuscript QA Summary",
        "Clichés flagged: " + statCliches.textContent,
        "Unresolved placeholders: " + statPlaceholders.textContent,
        "Numeric tokens detected: " + statNumbers.textContent,
      ];
      Array.from(deaiFindings.querySelectorAll("li")).forEach(function (li) {
        lines.push("- " + li.textContent);
      });
      copyWithNote(lines.join("\n"), deaiStatus, "audit report");
    });
    document.getElementById("btn-clear-deai").addEventListener("click", function () {
      deaiInput.value = "";
      baselineNumbers = null;
      deaiStatus.textContent = "";
      runDeaiScan();
    });
    if (!deaiInput.value.trim()) {
      deaiInput.value = SAMPLE_ABSTRACT;
      deaiStatus.textContent = "Live demo abstract loaded locally — paste your own text or click Clear.";
      runDeaiScan();
    }
  }

  const cliCopyStatus = document.getElementById("cli-copy-status");
  const btnCopyPip = document.getElementById("btn-copy-pip");
  const btnCopyLaunch20 = document.getElementById("btn-copy-launch20");
  if (btnCopyPip) {
    btnCopyPip.addEventListener("click", function () {
      copyWithNote("pip install alcyone-prose-lint alcyone-fig-qa alcyone-cite-audit", cliCopyStatus, "pip install command");
    });
  }
  if (btnCopyLaunch20) {
    btnCopyLaunch20.addEventListener("click", function () {
      copyWithNote("LAUNCH20", cliCopyStatus, "LAUNCH20 discount code");
    });
  }

  // 3. Tab 2: Print-Width Font Calibrator
  const presetEl = document.getElementById("journal-preset");
  const canvasEl = document.getElementById("canvas-width");
  const floorEl = document.getElementById("min-print-pt");
  const scaleEl = document.getElementById("calc-scale");
  const baseEl = document.getElementById("calc-base-pt");
  const panelEl = document.getElementById("calc-panel-pt");
  const pyBox = document.getElementById("code-python");
  const rBox = document.getElementById("code-r");
  const fontStatus = document.getElementById("font-status");

  function updateFontCalc() {
    if (!presetEl || !canvasEl || !floorEl) return;
    const targetIn = Math.max(2.0, parseFloat(presetEl.value) || 6.5);
    const canvasIn = Math.max(2.5, parseFloat(canvasEl.value) || 9.6);
    const floorPt = Math.max(5.0, parseFloat(floorEl.value) || 7.0);
    const scale = targetIn / canvasIn;
    const basePt = Math.ceil((floorPt / scale) * 2) / 2;
    const labelPt = +(basePt + 0.8).toFixed(1);
    const tickPt = +(Math.max(floorPt / scale, basePt - 0.5)).toFixed(1);
    const letterPt = +(basePt * 1.4).toFixed(1);

    scaleEl.textContent = scale.toFixed(3) + "x";
    baseEl.textContent = basePt.toFixed(1) + " pt";
    panelEl.textContent = letterPt.toFixed(1) + " pt";

    pyBox.textContent =
      "import matplotlib as mpl\n" +
      "mpl.rcParams.update({\n" +
      '    "font.family": "sans-serif",\n' +
      '    "font.sans-serif": ["Arial", "Helvetica", "DejaVu Sans"],\n' +
      '    "font.size": ' + basePt.toFixed(1) + ",\n" +
      '    "axes.labelsize": ' + labelPt.toFixed(1) + ",\n" +
      '    "xtick.labelsize": ' + tickPt.toFixed(1) + ",\n" +
      '    "ytick.labelsize": ' + tickPt.toFixed(1) + ",\n" +
      '    "legend.frameon": False,\n' +
      '    "axes.spines.top": False,\n' +
      '    "axes.spines.right": False,\n' +
      '    "pdf.fonttype": 42,\n' +
      '    "savefig.dpi": 400,\n' +
      "})";

    rBox.textContent =
      "library(ggplot2)\n" +
      "theme_publication <- function(base_size = " + basePt.toFixed(1) + ") {\n" +
      '  theme_classic(base_size = base_size, base_family = "Helvetica") +\n' +
      "    theme(\n" +
      '      axis.line = element_line(colour = "#3A3A3A", linewidth = 0.45),\n' +
      "      axis.text = element_text(size = rel(" + (tickPt / basePt).toFixed(2) + ")),\n" +
      "      axis.title = element_text(size = rel(" + (labelPt / basePt).toFixed(2) + '), face = "bold"),\n' +
      "      legend.background = element_blank(),\n" +
      "      panel.grid = element_blank()\n" +
      "    )\n" +
      "}";
  }

  if (presetEl) {
    [presetEl, canvasEl, floorEl].forEach(function (el) {
      el.addEventListener("input", updateFontCalc);
      el.addEventListener("change", updateFontCalc);
    });
    document.getElementById("btn-copy-py").addEventListener("click", function () {
      copyWithNote(pyBox.textContent, fontStatus, "Python rcParams");
    });
    document.getElementById("btn-copy-r").addEventListener("click", function () {
      copyWithNote(rBox.textContent, fontStatus, "R theme_publication");
    });
    updateFontCalc();
  }

  // 4. Tab 3: Dual-Tone Palette & OT1-Safe LaTeX Escaper
  const SWATCHES = [
    { name: "Teal Cohort", fill: "#C4ECDA", stroke: "#2F868D" },
    { name: "Slate Baseline", fill: "#DAE2F5", stroke: "#4B6EB0" },
    { name: "Coral Risk", fill: "#F5B7BE", stroke: "#C24B56" },
    { name: "Violet Subgroup", fill: "#E1DFEE", stroke: "#77609B" },
    { name: "Amber Sensitivity", fill: "#FCE0C9", stroke: "#D47A38" },
    { name: "Sage Control", fill: "#DDF0D8", stroke: "#548B50" },
    { name: "Neutral Ref", fill: "#D5D6DC", stroke: "#6C6F78" }
  ];

  const swatchGrid = document.getElementById("swatch-grid");
  const latexInput = document.getElementById("latex-input");
  const latexOutput = document.getElementById("latex-output");
  const latexStatus = document.getElementById("latex-status");

  if (swatchGrid) {
    SWATCHES.forEach(function (sw) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "swatch-btn";
      const chip = document.createElement("span");
      chip.className = "swatch-chip";
      chip.style.backgroundColor = sw.fill;
      chip.style.borderColor = sw.stroke;

      const meta = document.createElement("span");
      const title = document.createElement("strong");
      title.textContent = sw.name;
      title.style.display = "block";
      const codes = document.createElement("span");
      codes.textContent = sw.fill + " / " + sw.stroke;
      codes.style.fontSize = "0.82rem";
      codes.style.color = "var(--muted)";
      meta.appendChild(title);
      meta.appendChild(codes);

      btn.appendChild(chip);
      btn.appendChild(meta);
      btn.addEventListener("click", function () {
        copyWithNote('fill="' + sw.fill + '", stroke="' + sw.stroke + '"', latexStatus, sw.name + " hex pair");
      });
      swatchGrid.appendChild(btn);
    });
  }

  function escapeLatexCell(raw) {
    return raw
      .replace(/\\/g, "\\textbackslash{}")
      .replace(/&/g, "\\&")
      .replace(/%/g, "\\%")
      .replace(/_/g, "\\_")
      .replace(/#/g, "\\#")
      .replace(/>=/g, "$\\ge$")
      .replace(/<=/g, "$\\le$")
      .replace(/</g, "$<$")
      .replace(/>/g, "$>$");
  }

  if (latexInput && latexOutput) {
    const syncLatex = function () {
      latexOutput.textContent = escapeLatexCell(latexInput.value || "");
    };
    latexInput.addEventListener("input", syncLatex);
    document.getElementById("btn-copy-latex").addEventListener("click", function () {
      copyWithNote(latexOutput.textContent, latexStatus, "OT1-safe LaTeX");
    });
    syncLatex();
  }
})();
