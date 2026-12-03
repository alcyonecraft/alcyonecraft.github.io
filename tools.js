(function (root) {
  "use strict";

  // =========================================================================
  // Pure, Testable Core Functions (No DOM dependency)
  // =========================================================================

  function normalizeDoi(raw) {
    if (!raw) return "";
    return String(raw)
      .trim()
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
      .replace(/^doi:\s*/i, "")
      .replace(/[.,;)\]]+$/, "")
      .trim()
      .toLowerCase();
  }

  function tokenizeTitle(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/[{}\[\]()]/g, " ")
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(function (w) { return w.length > 1; });
  }

  function titleSimilarity(a, b) {
    const ta = new Set(tokenizeTitle(a));
    const tb = new Set(tokenizeTitle(b));
    if (ta.size === 0 || tb.size === 0) return 0;
    let inter = 0;
    ta.forEach(function (w) { if (tb.has(w)) inter += 1; });
    const union = ta.size + tb.size - inter;
    return union === 0 ? 0 : inter / union;
  }

  function extractBibField(body, fieldName) {
    const re = new RegExp("(?:^|[\\s,])" + fieldName + "\\s*=\\s*", "i");
    const m = re.exec(body);
    if (!m) return "";
    let idx = m.index + m[0].length;
    if (idx >= body.length) return "";
    const ch = body[idx];
    if (ch === "{") {
      let depth = 0;
      let start = idx + 1;
      for (let i = idx; i < body.length; i += 1) {
        if (body[i] === "{") depth += 1;
        else if (body[i] === "}") {
          depth -= 1;
          if (depth === 0) return body.slice(start, i).replace(/\s+/g, " ").trim();
        }
      }
      return body.slice(start).replace(/\s+/g, " ").trim();
    }
    if (ch === '"') {
      let start = idx + 1;
      for (let i = start; i < body.length; i += 1) {
        if (body[i] === '"' && body[i - 1] !== "\\") {
          return body.slice(start, i).replace(/\s+/g, " ").trim();
        }
      }
      return body.slice(start).replace(/\s+/g, " ").trim();
    }
    const rest = body.slice(idx).match(/^([^,\r\n}]+)/);
    return rest ? rest[1].trim() : "";
  }

  function parseBibtexEntries(raw) {
    const text = String(raw || "").trim();
    if (!text) return [];
    const entries = [];
    if (text.indexOf("@") !== -1) {
      let i = 0;
      while (i < text.length) {
        const atIdx = text.indexOf("@", i);
        if (atIdx === -1) break;
        const headMatch = text.slice(atIdx).match(/^@([a-zA-Z]+)\s*\{\s*([^,\s]+)\s*,/);
        if (!headMatch) {
          i = atIdx + 1;
          continue;
        }
        const openBrace = text.indexOf("{", atIdx);
        let depth = 0;
        let endIdx = text.length;
        for (let k = openBrace; k < text.length; k += 1) {
          if (text[k] === "{") depth += 1;
          else if (text[k] === "}") {
            depth -= 1;
            if (depth === 0) {
              endIdx = k;
              break;
            }
          }
        }
        const body = text.slice(openBrace + headMatch[0].length - headMatch[0].indexOf("{") - 1, endIdx);
        const type = headMatch[1].toLowerCase();
        if (type !== "comment" && type !== "preamble" && type !== "string") {
          entries.push({
            key: headMatch[2].trim(),
            type: type,
            title: extractBibField(body, "title"),
            year: extractBibField(body, "year"),
            author: extractBibField(body, "author"),
            doi: normalizeDoi(extractBibField(body, "doi")),
          });
        }
        i = endIdx + 1;
      }
      if (entries.length > 0) return entries;
    }

    // Fallback: line-by-line DOIs
    const lines = text.split(/\r?\n/);
    lines.forEach(function (line, idx) {
      const doiMatch = line.match(/(10\.\d{4,9}\/[^\s,;]+)/i);
      if (doiMatch) {
        entries.push({
          key: "doi_" + (idx + 1),
          type: "doi",
          title: "",
          year: "",
          author: "",
          doi: normalizeDoi(doiMatch[1]),
        });
      }
    });
    return entries;
  }

  function classifyCitationResult(entry, crData, oaData) {
    if (!entry.doi) {
      return {
        state: "MISSING_DOI",
        label: "Missing DOI",
        badgeClass: "badge-muted",
        remoteTitle: "",
        remoteYear: "",
        note: "Entry has no DOI field; cannot verify against Crossref/OpenAlex.",
      };
    }

    const crWork = crData && crData.message ? crData.message : null;
    const oaWork = oaData && oaData.id ? oaData : null;

    if (!crWork && !oaWork) {
      return {
        state: "UNRESOLVABLE_DOI",
        label: "Unresolvable DOI (404)",
        badgeClass: "badge-danger",
        remoteTitle: "",
        remoteYear: "",
        note: "DOI failed to resolve in both Crossref and OpenAlex (possible hallucinated DOI).",
      };
    }

    const crRetracted = Boolean(
      crWork &&
      Array.isArray(crWork["update-to"]) &&
      crWork["update-to"].some(function (u) {
        const t = String(u.type || "").toLowerCase();
        return t.indexOf("retract") !== -1 || t.indexOf("concern") !== -1;
      })
    );
    const crRelationRetract = Boolean(
      crWork &&
      crWork.relation &&
      (crWork.relation["is-retracted-by"] || crWork.relation["has-expression-of-concern"])
    );
    const oaRetracted = Boolean(oaWork && oaWork.is_retracted);

    const remoteTitle = (
      (crWork && Array.isArray(crWork.title) && crWork.title[0]) ||
      (oaWork && oaWork.title) ||
      ""
    ).replace(/\s+/g, " ").trim();

    let remoteYear = "";
    if (oaWork && oaWork.publication_year) {
      remoteYear = String(oaWork.publication_year);
    } else if (crWork && crWork.issued && crWork.issued["date-parts"] && crWork.issued["date-parts"][0]) {
      remoteYear = String(crWork.issued["date-parts"][0][0] || "");
    }

    if (crRetracted || crRelationRetract || oaRetracted) {
      return {
        state: "RETRACTED",
        label: "RETRACTED / ALERT",
        badgeClass: "badge-danger",
        remoteTitle: remoteTitle,
        remoteYear: remoteYear,
        note: "Retraction or expression-of-concern flag detected in Crossref/OpenAlex metadata.",
      };
    }

    if (entry.title && remoteTitle) {
      const sim = titleSimilarity(entry.title, remoteTitle);
      if (sim < 0.55) {
        return {
          state: "METADATA_MISMATCH",
          label: "Title Mismatch",
          badgeClass: "badge-warn",
          remoteTitle: remoteTitle,
          remoteYear: remoteYear,
          note: "Claimed title diverges from Crossref/OpenAlex record (Jaccard " + sim.toFixed(2) + ").",
        };
      }
    }

    if (entry.year && remoteYear) {
      const y1 = parseInt(entry.year, 10);
      const y2 = parseInt(remoteYear, 10);
      if (!isNaN(y1) && !isNaN(y2) && Math.abs(y1 - y2) > 1) {
        return {
          state: "METADATA_MISMATCH",
          label: "Year Mismatch",
          badgeClass: "badge-warn",
          remoteTitle: remoteTitle,
          remoteYear: remoteYear,
          note: "BibTeX year (" + y1 + ") differs from registry year (" + y2 + ").",
        };
      }
    }

    return {
      state: "VERIFIED",
      label: "Verified",
      badgeClass: "badge-ok",
      remoteTitle: remoteTitle,
      remoteYear: remoteYear,
      note: "DOI resolved cleanly with consistent title/year and zero retraction notices.",
    };
  }

  function escapeLatexCell(raw) {
    return String(raw || "")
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

  function parseCsvLine(line, sep) {
    if (sep === "\t") {
      return line.split("\t").map(function (c) { return c.trim(); });
    }
    const cells = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === sep && !inQuotes) {
        cells.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  }

  function parseNumericCell(val) {
    const cleaned = String(val || "").trim().replace(/[%+,]/g, "");
    const m = cleaned.match(/^(-?\d+(?:\.\d+)?)(?:\s*(?:\+-|±|\(|\[).*)?$/);
    if (!m) return null;
    const num = parseFloat(m[1]);
    return isNaN(num) ? null : num;
  }

  function parseDelimitedTable(rawText) {
    const lines = String(rawText || "")
      .split(/\r?\n/)
      .map(function (l) { return l.trim(); })
      .filter(Boolean);
    if (lines.length === 0) return { headers: [], rows: [] };
    const sep = lines[0].indexOf("\t") !== -1 ? "\t" : ",";
    const headers = parseCsvLine(lines[0], sep);
    const rows = lines.slice(1).map(function (line) {
      const parsed = parseCsvLine(line, sep);
      while (parsed.length < headers.length) parsed.push("");
      return parsed.slice(0, headers.length);
    });
    return { headers: headers, rows: rows };
  }

  function rankTableColumns(headers, rows, direction, ignoreFirstN) {
    const ranks = rows.map(function () { return new Array(headers.length).fill(0); });
    const isNumCol = headers.map(function () { return false; });
    if (!rows.length) return { ranks: ranks, isNumCol: isNumCol };

    for (let c = 0; c < headers.length; c += 1) {
      const nums = [];
      for (let r = 0; r < rows.length; r += 1) {
        const val = parseNumericCell(rows[r][c]);
        if (val !== null) nums.push({ r: r, v: val });
      }
      if (nums.length >= Math.max(2, Math.ceil(rows.length * 0.5))) {
        isNumCol[c] = true;
      }
      if (direction === "none" || c < ignoreFirstN || !isNumCol[c] || nums.length < 2) {
        continue;
      }
      const uniqueSorted = Array.from(new Set(nums.map(function (x) { return x.v; }))).sort(function (a, b) {
        return direction === "min" ? a - b : b - a;
      });
      const bestVal = uniqueSorted[0];
      const secondVal = uniqueSorted.length > 1 ? uniqueSorted[1] : null;
      nums.forEach(function (item) {
        if (item.v === bestVal) ranks[item.r][c] = 1;
        else if (secondVal !== null && item.v === secondVal) ranks[item.r][c] = 2;
      });
    }
    return { ranks: ranks, isNumCol: isNumCol };
  }

  function buildBooktabsLatex(headers, rows, caption, direction, ignoreFirstN) {
    if (!headers.length) return "";
    const meta = rankTableColumns(headers, rows, direction, ignoreFirstN);
    const colSpec = meta.isNumCol.map(function (isN, idx) {
      if (idx === 0) return "l";
      return isN ? "r" : "l";
    }).join("");

    const lines = [
      "\\begin{table}[t]",
      "\\centering",
      "\\caption{" + escapeLatexCell(caption || "Benchmark results.") + "}",
      "\\begin{tabular}{" + colSpec + "}",
      "\\toprule",
      headers.map(escapeLatexCell).join(" & ") + " \\\\",
      "\\midrule",
    ];

    rows.forEach(function (row, rIdx) {
      const cells = row.map(function (cell, cIdx) {
        const safe = escapeLatexCell(cell);
        const rk = meta.ranks[rIdx][cIdx];
        if (rk === 1) return "\\textbf{" + safe + "}";
        if (rk === 2) return "\\underline{" + safe + "}";
        return safe;
      });
      lines.push(cells.join(" & ") + " \\\\");
    });

    lines.push("\\bottomrule");
    lines.push("\\end{tabular}");
    lines.push("\\end{table}");
    return lines.join("\n");
  }

  function computePrintDpi(pixelWidth, pixelHeight, targetWidthInches) {
    const pw = Math.max(1, Number(pixelWidth) || 0);
    const ph = Math.max(1, Number(pixelHeight) || 0);
    const ti = Math.max(0.5, Number(targetWidthInches) || 6.5);
    const effDpi = pw / ti;
    const heightIn = ph / effDpi;
    let verdict = "PASS (>=400 dpi)";
    let level = "ok";
    if (effDpi < 300) {
      verdict = "FAIL (<300 dpi)";
      level = "danger";
    } else if (effDpi < 400) {
      verdict = "PHOTO OK / LINE ART LOW";
      level = "warn";
    }
    return {
      effectiveDpi: Math.round(effDpi),
      heightInches: +heightIn.toFixed(2),
      verdict: verdict,
      level: level,
    };
  }

  const CVD_MATRICES = {
    deuteranopia: [
      0.367322, 0.860646, -0.227968,
      0.280085, 0.672501, 0.047413,
      -0.011820, 0.042940, 0.968881,
    ],
    protanopia: [
      0.152286, 1.052583, -0.204868,
      0.114503, 0.786281, 0.099216,
      -0.003882, -0.048116, 1.051998,
    ],
    tritanopia: [
      1.255528, -0.076749, -0.178779,
      -0.078411, 0.930809, 0.147602,
      0.004733, 0.691367, 0.303900,
    ],
    grayscale: [
      0.2126, 0.7152, 0.0722,
      0.2126, 0.7152, 0.0722,
      0.2126, 0.7152, 0.0722,
    ],
  };

  function transformRgbPixel(r, g, b, mode) {
    const mat = CVD_MATRICES[mode];
    if (!mat) return [r, g, b];
    const clamp = function (v) { return Math.max(0, Math.min(255, Math.round(v))); };
    return [
      clamp(mat[0] * r + mat[1] * g + mat[2] * b),
      clamp(mat[3] * r + mat[4] * g + mat[5] * b),
      clamp(mat[6] * r + mat[7] * g + mat[8] * b),
    ];
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      normalizeDoi: normalizeDoi,
      titleSimilarity: titleSimilarity,
      parseBibtexEntries: parseBibtexEntries,
      classifyCitationResult: classifyCitationResult,
      escapeLatexCell: escapeLatexCell,
      parseDelimitedTable: parseDelimitedTable,
      rankTableColumns: rankTableColumns,
      buildBooktabsLatex: buildBooktabsLatex,
      computePrintDpi: computePrintDpi,
      transformRgbPixel: transformRgbPixel,
    };
  }

  if (typeof document === "undefined") return;

  // =========================================================================
  // Browser Interactive Controller
  // =========================================================================

  // 1. Accessible Tabs + Hash Deep-Linking + hidden="until-found"
  const shell = document.querySelector(".tabs-shell");
  const tablist = shell ? shell.querySelector('[role="tablist"]') : null;
  const tabs = tablist ? Array.from(tablist.querySelectorAll('[role="tab"]')) : [];
  const panels = shell ? Array.from(shell.querySelectorAll('[role="tabpanel"]')) : [];

  function activateTab(targetTab, focusTab) {
    if (!targetTab) return;
    tabs.forEach(function (tab, idx) {
      const selected = tab === targetTab;
      tab.setAttribute("aria-selected", selected ? "true" : "false");
      if (selected) tab.setAttribute("focusgroupstart", "");
      else tab.removeAttribute("focusgroupstart");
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
    if (focusTab) targetTab.focus();
  }

  tabs.forEach(function (tab, idx) {
    tab.addEventListener("click", function () {
      activateTab(tab, false);
      if (panels[idx] && window.history && window.history.replaceState) {
        window.history.replaceState(null, "", "#" + panels[idx].id);
      }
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
      if (idx >= 0 && tabs[idx]) activateTab(tabs[idx], false);
    });
  }

  function applyHashTab() {
    const hashId = window.location.hash ? window.location.hash.slice(1) : "";
    if (!hashId) return;
    const idx = panels.findIndex(function (p) { return p.id === hashId; });
    if (idx >= 0 && tabs[idx]) activateTab(tabs[idx], false);
  }
  applyHashTab();
  window.addEventListener("hashchange", applyHashTab);

  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (_) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyWithNote(text, statusEl, label) {
    if (!statusEl) return;
    const done = function () { statusEl.textContent = "Copied " + label + "."; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () {
        statusEl.textContent = fallbackCopy(text) ? "Copied " + label + "." : "Clipboard permission declined.";
      });
      return;
    }
    statusEl.textContent = fallbackCopy(text) ? "Copied " + label + "." : "Copy manually from box above.";
  }

  // 2. Tab 1: Academic De-AI & Numeric Conservation Linter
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
    { re: /\bmeticulous(?:ly)?\b|\bseamless(?:ly)?\b|\brobust\s+framework\b/gi, tip: "State validation criteria explicitly." },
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
  function extractNumbers(text) { return (text.match(NUMBER_RE) || []).slice().sort(); }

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
        if (sp.start > cursor) deaiHighlight.appendChild(document.createTextNode(text.slice(cursor, sp.start)));
        const mark = document.createElement("mark");
        mark.className = sp.kind;
        mark.textContent = text.slice(sp.start, sp.end);
        deaiHighlight.appendChild(mark);
        cursor = sp.end;
      });
      if (cursor < text.length) deaiHighlight.appendChild(document.createTextNode(text.slice(cursor)));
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
      Array.from(deaiFindings.querySelectorAll("li")).forEach(function (li) { lines.push("- " + li.textContent); });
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
      copyWithNote("pip install alcyone-prose-lint alcyone-fig-qa alcyone-cite-audit alcyone-prisma-dedup", cliCopyStatus, "pip install command");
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
    { name: "Neutral Ref", fill: "#D5D6DC", stroke: "#6C6F78" },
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

  if (latexInput && latexOutput) {
    const syncLatex = function () { latexOutput.textContent = escapeLatexCell(latexInput.value || ""); };
    latexInput.addEventListener("input", syncLatex);
    document.getElementById("btn-copy-latex").addEventListener("click", function () {
      copyWithNote(latexOutput.textContent, latexStatus, "OT1-safe LaTeX");
    });
    syncLatex();
  }

  // 5. Tab 4: BibTeX & DOI Retraction Verifier
  const bibInput = document.getElementById("bib-input");
  const bibResults = document.getElementById("bib-results");
  const bibStatus = document.getElementById("bib-status");
  const bibStatVerified = document.getElementById("bib-stat-verified");
  const bibStatRetracted = document.getElementById("bib-stat-retracted");
  const bibStatFlagged = document.getElementById("bib-stat-flagged");

  const SAMPLE_BIBTEX =
    "@article{Vaswani2017Attention,\n" +
    "  title={Attention Is All You Need},\n" +
    "  author={Vaswani, Ashish and Shazeer, Noam},\n" +
    "  year={2017},\n" +
    "  doi={10.48550/arXiv.1706.03762}\n" +
    "}\n\n" +
    "@article{Lancet2020RetractedExample,\n" +
    "  title={Hydroxychloroquine or chloroquine with or without a macrolide for treatment of COVID-19},\n" +
    "  author={Mehra, Mandeep R.},\n" +
    "  year={2020},\n" +
    "  doi={10.1016/S0140-6736(20)31180-6}\n" +
    "}\n\n" +
    "@article{Hallucinated2025Fake,\n" +
    "  title={Neural Quantum Biomarkers for Universal Cancer Cure},\n" +
    "  author={Doe, Jane},\n" +
    "  year={2025},\n" +
    "  doi={10.9999/fake.hallucination.2025}\n" +
    "}";

  let lastBibAuditRows = [];

  async function fetchJsonSafe(url) {
    try {
      const resp = await fetch(url, { headers: { Accept: "application/json" } });
      if (!resp.ok) return null;
      return await resp.json();
    } catch (_) {
      return null;
    }
  }

  function renderBibCards(rows) {
    bibResults.textContent = "";
    if (!rows.length) {
      const empty = document.createElement("div");
      empty.className = "bib-card";
      empty.textContent = "No BibTeX entries or DOIs detected.";
      bibResults.appendChild(empty);
      return;
    }
    rows.forEach(function (item) {
      const card = document.createElement("div");
      card.className = "bib-card";

      const head = document.createElement("div");
      head.className = "bib-card-head";
      const keyEl = document.createElement("strong");
      keyEl.textContent = item.entry.key + (item.entry.doi ? " (" + item.entry.doi + ")" : "");
      const badge = document.createElement("span");
      badge.className = "badge-pill " + item.result.badgeClass;
      badge.textContent = item.result.label;
      head.appendChild(keyEl);
      head.appendChild(badge);
      card.appendChild(head);

      const tEl = document.createElement("p");
      tEl.className = "bib-card-title";
      tEl.textContent = item.result.remoteTitle || item.entry.title || "(No title metadata)";
      card.appendChild(tEl);

      const mEl = document.createElement("p");
      mEl.className = "bib-card-meta";
      mEl.textContent = item.result.note + (item.result.remoteYear ? " Registry year: " + item.result.remoteYear + "." : "");
      card.appendChild(mEl);

      if (item.entry.doi) {
        const link = document.createElement("a");
        link.href = "https://doi.org/" + encodeURIComponent(item.entry.doi);
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "Open doi.org record";
        link.style.fontSize = "0.82rem";
        link.style.display = "inline-block";
        link.style.marginTop = "4px";
        card.appendChild(link);
      }
      bibResults.appendChild(card);
    });
  }

  async function runBibVerification() {
    if (!bibInput) return;
    const entries = parseBibtexEntries(bibInput.value);
    if (!entries.length) {
      bibStatus.textContent = "Paste at least one BibTeX entry or DOI first.";
      renderBibCards([]);
      return;
    }
    const capped = entries.slice(0, 25);
    bibStatus.textContent = "Checking " + capped.length + " citation(s) via Crossref & OpenAlex...";
    bibStatVerified.textContent = "0";
    bibStatRetracted.textContent = "0";
    bibStatFlagged.textContent = "0";

    const rows = await Promise.all(capped.map(async function (entry) {
      if (!entry.doi) {
        return { entry: entry, result: classifyCitationResult(entry, null, null) };
      }
      const encDoi = encodeURIComponent(entry.doi);
      const pair = await Promise.all([
        fetchJsonSafe("https://api.crossref.org/works/" + encDoi),
        fetchJsonSafe("https://api.openalex.org/works/https://doi.org/" + encDoi),
      ]);
      return { entry: entry, result: classifyCitationResult(entry, pair[0], pair[1]) };
    }));

    let vCount = 0;
    let rCount = 0;
    let fCount = 0;
    rows.forEach(function (r) {
      if (r.result.state === "VERIFIED") vCount += 1;
      else if (r.result.state === "RETRACTED") rCount += 1;
      else fCount += 1;
    });
    bibStatVerified.textContent = String(vCount);
    bibStatRetracted.textContent = String(rCount);
    bibStatFlagged.textContent = String(fCount);
    lastBibAuditRows = rows;
    renderBibCards(rows);
    bibStatus.textContent = "Audit complete (" + rows.length + " entries checked).";
  }

  if (bibInput) {
    bibInput.value = SAMPLE_BIBTEX;
    document.getElementById("btn-bib-sample").addEventListener("click", function () {
      bibInput.value = SAMPLE_BIBTEX;
      bibStatus.textContent = "Loaded 3-entry sample (1 valid, 1 retracted, 1 hallucinated DOI). Click 'Verify Citations Now'.";
    });
    document.getElementById("btn-bib-verify").addEventListener("click", runBibVerification);
    document.getElementById("btn-bib-copy").addEventListener("click", function () {
      if (!lastBibAuditRows.length) {
        bibStatus.textContent = "Run verification first before copying the audit report.";
        return;
      }
      const md = ["| Key | DOI | Status | Note |", "| --- | --- | --- | --- |"];
      lastBibAuditRows.forEach(function (r) {
        md.push("| " + r.entry.key + " | " + (r.entry.doi || "-") + " | " + r.result.state + " | " + r.result.note + " |");
      });
      copyWithNote(md.join("\n"), bibStatus, "Markdown citation audit");
    });
    document.getElementById("btn-bib-clear").addEventListener("click", function () {
      bibInput.value = "";
      lastBibAuditRows = [];
      bibStatVerified.textContent = "0";
      bibStatRetracted.textContent = "0";
      bibStatFlagged.textContent = "0";
      bibStatus.textContent = "";
      renderBibCards([]);
    });
  }

  // 6. Tab 5: CSV / TSV -> Publication Three-Line Table
  const tableInput = document.getElementById("table-input");
  const tableCaption = document.getElementById("table-caption");
  const tableDirection = document.getElementById("table-direction");
  const tableIgnoreCols = document.getElementById("table-ignore-cols");
  const tablePreviewWrap = document.getElementById("table-preview-wrap");
  const tableLatexOut = document.getElementById("table-latex-out");
  const tableStatus = document.getElementById("table-status");

  const SAMPLE_CSV_ML =
    "Model,AUROC,AUPRC,Calibration Slope,Brier Score\n" +
    "Logistic Baseline,0.784,0.642,0.89,0.184\n" +
    "Random Forest,0.831,0.715,0.92,0.156\n" +
    "XGBoost,0.862,0.758,0.95,0.141\n" +
    "Multimodal Fusion (Ours),0.914,0.826,0.98,0.112";

  const SAMPLE_CSV_CLIN =
    "Subgroup,Training (n=600),External (n=300),Adjusted OR (95% CI),P value\n" +
    "Age >= 65 yr,248 (41.3%),129 (43.0%),1.42 (1.08-1.87),0.012\n" +
    "Stage III-IV,194 (32.3%),102 (34.0%),2.31 (1.69-3.16),<0.001\n" +
    "Vascular Invasion,118 (19.7%),63 (21.0%),1.89 (1.31-2.72),0.001";

  let lastHtmlTableString = "";

  function renderThreeLineTable() {
    if (!tableInput) return;
    const parsed = parseDelimitedTable(tableInput.value);
    const caption = tableCaption ? tableCaption.value : "";
    const dir = tableDirection ? tableDirection.value : "max";
    const ignoreN = Math.max(0, parseInt(tableIgnoreCols ? tableIgnoreCols.value : "1", 10) || 0);

    tablePreviewWrap.textContent = "";
    if (!parsed.headers.length) {
      tablePreviewWrap.appendChild(document.createTextNode("Paste CSV or TSV rows to render the three-line table."));
      tableLatexOut.textContent = "";
      lastHtmlTableString = "";
      return;
    }

    const meta = rankTableColumns(parsed.headers, parsed.rows, dir, ignoreN);
    const capEl = document.createElement("p");
    capEl.className = "academic-table-caption";
    capEl.textContent = caption;
    tablePreviewWrap.appendChild(capEl);

    const tbl = document.createElement("table");
    tbl.className = "academic-table";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    parsed.headers.forEach(function (h, idx) {
      const th = document.createElement("th");
      if (meta.isNumCol[idx] && idx > 0) th.className = "num";
      th.textContent = h;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = document.createElement("tbody");
    parsed.rows.forEach(function (row, rIdx) {
      const tr = document.createElement("tr");
      row.forEach(function (cell, cIdx) {
        const td = document.createElement("td");
        if (meta.isNumCol[cIdx] && cIdx > 0) td.className = "num";
        const rk = meta.ranks[rIdx][cIdx];
        if (rk === 1) {
          const b = document.createElement("strong");
          b.textContent = cell;
          td.appendChild(b);
        } else if (rk === 2) {
          const u = document.createElement("u");
          u.textContent = cell;
          td.appendChild(u);
        } else {
          td.textContent = cell;
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    tbl.appendChild(tbody);
    tablePreviewWrap.appendChild(tbl);

    tableLatexOut.textContent = buildBooktabsLatex(parsed.headers, parsed.rows, caption, dir, ignoreN);
    lastHtmlTableString = tbl.outerHTML;
  }

  if (tableInput) {
    tableInput.value = SAMPLE_CSV_ML;
    [tableInput, tableCaption, tableDirection, tableIgnoreCols].forEach(function (el) {
      if (el) {
        el.addEventListener("input", renderThreeLineTable);
        el.addEventListener("change", renderThreeLineTable);
      }
    });
    document.getElementById("btn-table-sample-ml").addEventListener("click", function () {
      tableInput.value = SAMPLE_CSV_ML;
      tableDirection.value = "max";
      tableIgnoreCols.value = "1";
      tableCaption.value = "Cross-validation performance across benchmark cohorts (best bold, second underlined).";
      renderThreeLineTable();
    });
    document.getElementById("btn-table-sample-clin").addEventListener("click", function () {
      tableInput.value = SAMPLE_CSV_CLIN;
      tableDirection.value = "none";
      tableIgnoreCols.value = "1";
      tableCaption.value = "Multivariable predictors in training and external validation cohorts.";
      renderThreeLineTable();
    });
    document.getElementById("btn-table-copy-tex").addEventListener("click", function () {
      copyWithNote(tableLatexOut.textContent, tableStatus, "LaTeX booktabs table");
    });
    document.getElementById("btn-table-copy-html").addEventListener("click", function () {
      copyWithNote(lastHtmlTableString, tableStatus, "HTML three-line table");
    });
    renderThreeLineTable();
  }

  // 7. Tab 6: Figure Print DPI & Colorblindness Simulator
  const dpiDropzone = document.getElementById("dpi-dropzone");
  const dpiFileInput = document.getElementById("dpi-file-input");
  const dpiWidthPreset = document.getElementById("dpi-width-preset");
  const dpiCvdMode = document.getElementById("dpi-cvd-mode");
  const dpiValPx = document.getElementById("dpi-val-px");
  const dpiValEff = document.getElementById("dpi-val-eff");
  const dpiValVerdict = document.getElementById("dpi-val-verdict");
  const dpiStatus = document.getElementById("dpi-status");
  const canvasOrig = document.getElementById("canvas-orig");
  const canvasSim = document.getElementById("canvas-sim");
  const cvdSimLabel = document.getElementById("cvd-sim-label");

  let currentImgDims = { w: 0, h: 0 };

  function updateDpiMetricsAndSim() {
    if (!canvasOrig || !canvasSim || !currentImgDims.w) return;
    const targetIn = parseFloat(dpiWidthPreset.value) || 7.2;
    const mode = dpiCvdMode.value || "deuteranopia";
    const qa = computePrintDpi(currentImgDims.w, currentImgDims.h, targetIn);

    dpiValPx.textContent = currentImgDims.w + " x " + currentImgDims.h;
    dpiValEff.textContent = qa.effectiveDpi + " dpi";
    dpiValVerdict.textContent = qa.verdict;
    dpiStatus.textContent =
      "At " + targetIn.toFixed(2) + " in width, print height = " + qa.heightInches + " in (" + qa.effectiveDpi + " dpi).";
    cvdSimLabel.textContent = "Simulated: " + dpiCvdMode.options[dpiCvdMode.selectedIndex].text;

    const ctxOrig = canvasOrig.getContext("2d");
    const ctxSim = canvasSim.getContext("2d");
    canvasSim.width = canvasOrig.width;
    canvasSim.height = canvasOrig.height;

    const imgData = ctxOrig.getImageData(0, 0, canvasOrig.width, canvasOrig.height);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      const rgb = transformRgbPixel(data[i], data[i + 1], data[i + 2], mode);
      data[i] = rgb[0];
      data[i + 1] = rgb[1];
      data[i + 2] = rgb[2];
    }
    ctxSim.putImageData(imgData, 0, 0);
  }

  function loadBitmapOntoCanvas(img, realW, realH) {
    currentImgDims = { w: realW, h: realH };
    const maxPreviewW = 900;
    const scale = realW > maxPreviewW ? maxPreviewW / realW : 1;
    canvasOrig.width = Math.round(realW * scale);
    canvasOrig.height = Math.round(realH * scale);
    const ctx = canvasOrig.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvasOrig.width, canvasOrig.height);
    ctx.drawImage(img, 0, 0, canvasOrig.width, canvasOrig.height);
    updateDpiMetricsAndSim();
  }

  function drawBuiltInDemoFigure() {
    if (!canvasOrig) return;
    // Simulate a crisp 2880x1800 figure downscaled to preview canvas
    const w = 720;
    const h = 450;
    canvasOrig.width = w;
    canvasOrig.height = h;
    currentImgDims = { w: 2880, h: 1800 };
    const ctx = canvasOrig.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);

    // Axes (no top/right spines)
    ctx.strokeStyle = "#3a3a3a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(70, 40);
    ctx.lineTo(70, 390);
    ctx.lineTo(680, 390);
    ctx.stroke();

    // Bars in Soft-Academic palette vs risky red/green test
    const bars = [
      { label: "Baseline", val: 180, fill: "#DAE2F5", stroke: "#4B6EB0" },
      { label: "Cohort A", val: 250, fill: "#C4ECDA", stroke: "#2F868D" },
      { label: "Risk High", val: 290, fill: "#F5B7BE", stroke: "#C24B56" },
      { label: "Model X", val: 315, fill: "#FCE0C9", stroke: "#D47A38" },
    ];
    ctx.font = "600 15px -apple-system, Arial, sans-serif";
    bars.forEach(function (b, i) {
      const x = 115 + i * 140;
      const y = 390 - b.val;
      ctx.fillStyle = b.fill;
      ctx.fillRect(x, y, 82, b.val);
      ctx.strokeStyle = b.stroke;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(x, y, 82, b.val);
      ctx.fillStyle = "#3a3a3a";
      ctx.fillText(b.label, x + 6, 415);
    });
    ctx.fillStyle = "#1f2226";
    ctx.font = "700 18px -apple-system, Arial, sans-serif";
    ctx.fillText("Demo Figure (2880 x 1800 px = 400 dpi at 7.20 in)", 70, 28);
    updateDpiMetricsAndSim();
  }

  function handleSelectedFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function (ev) {
      const img = new Image();
      img.onload = function () {
        loadBitmapOntoCanvas(img, img.naturalWidth || 1200, img.naturalHeight || 800);
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }

  if (dpiDropzone && dpiFileInput) {
    dpiDropzone.addEventListener("click", function () { dpiFileInput.click(); });
    dpiDropzone.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        dpiFileInput.click();
      }
    });
    dpiFileInput.addEventListener("change", function () {
      if (dpiFileInput.files && dpiFileInput.files[0]) handleSelectedFile(dpiFileInput.files[0]);
    });
    dpiDropzone.addEventListener("dragover", function (ev) {
      ev.preventDefault();
      dpiDropzone.classList.add("is-dragover");
    });
    dpiDropzone.addEventListener("dragleave", function () {
      dpiDropzone.classList.remove("is-dragover");
    });
    dpiDropzone.addEventListener("drop", function (ev) {
      ev.preventDefault();
      dpiDropzone.classList.remove("is-dragover");
      if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0]) {
        handleSelectedFile(ev.dataTransfer.files[0]);
      }
    });
    dpiWidthPreset.addEventListener("change", updateDpiMetricsAndSim);
    dpiCvdMode.addEventListener("change", updateDpiMetricsAndSim);
    document.getElementById("btn-dpi-demo").addEventListener("click", drawBuiltInDemoFigure);
    drawBuiltInDemoFigure();
  }
})(typeof window !== "undefined" ? window : globalThis);
