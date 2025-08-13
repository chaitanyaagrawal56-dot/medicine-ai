(function () {
  'use strict';
  if (window.__MED_MM_INIT__) return;
  window.__MED_MM_INIT__ = true;

  /***********************
   * Medicine Manager — script.js (Animated + Undo)
   * - Modal open/close (X, outside, Esc)
   * - Offline AI (USE) + learning corrections
   * - Dynamic semantic index + embedding cache
   * - Add/Edit/Delete, Search, Stats
   * - Export/Import JSON & CSV, Voice add, OCR
   * - ✨ Animations for add & delete
   * - ⎌ 5s Undo for Delete (snackbar + Ctrl/Cmd+Z)
   ***********************/

  /* ========== Storage & helpers ========== */
  const STORAGE_KEY = "medicines_v4";
  let meds = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  const lowThreshold = 5;

  const uid = () => Math.random().toString(36).slice(2, 9);
  const nowISO = () => new Date().toISOString();
  const capitalize = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const daysUntil = (iso) => {
    if (!iso) return Infinity;
    const a = new Date(iso), b = new Date();
    return Math.ceil((a - b) / (1000 * 60 * 60 * 24));
  };
  const save = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(meds));

  /* ========== DOM refs (declare ONCE) ========== */
  // Top controls & list
  const searchEl       = document.getElementById("search");
  const listEl         = document.getElementById("list");
  const subtitle       = document.getElementById("subtitle");
  const totalCount     = document.getElementById("totalCount");
  const expiringCount  = document.getElementById("expiringCount");
  const lowCount       = document.getElementById("lowCount");
  const thresholdLabel = document.getElementById("thresholdLabel");

  // Buttons
  const btnAddOpen   = document.getElementById("btnAdd");
  const btnClearAll  = document.getElementById("btnClear");
  const btnExport    = document.getElementById("btnExport");
  const btnExportCSV = document.getElementById("btnExportCSV");
  const importFile   = document.getElementById("importFile");
  const btnVoice     = document.getElementById("btnVoice");
  const imgFile      = document.getElementById("imgFile");

  // Modal + form inputs
  const modalBg       = document.getElementById("modal");
  const modalDialog   = modalBg ? modalBg.querySelector(".modal") : null;
  const btnClose      = document.getElementById("modalClose");
  const modalTitle    = document.getElementById("modalTitle");
  const form          = document.getElementById("form");

  const NAME_INPUT     = document.getElementById("name");
  const CAT_INPUT      = document.getElementById("category");
  const DOSAGE_INPUT   = document.getElementById("dosage");
  const QUANTITY_INPUT = document.getElementById("quantity");
  const EXPIRY_INPUT   = document.getElementById("expiry");
  const LOCATION_INPUT = document.getElementById("location");
  const AI_SUGGEST     = document.getElementById("aiSuggest");
  const btnAddMore     = document.getElementById("modalAddMore");

  // Quick parse
  const quickText      = document.getElementById("quickText");
  const btnQuickParse  = document.getElementById("btnQuickParse");

  // Optional learned count UI + AI status
  const corrCountEl    = document.getElementById("corrCount");
  const AI_STATUS      = document.getElementById("aiStatus");

  /* ========== Modal open/close (final, reliable) ========== */
  let editId = null;

  function openModal(title, prefill) {
    if (!modalBg) return;
    if (modalTitle) modalTitle.textContent = title || "Add Medicine";

    modalBg.classList.remove("hidden");
    modalBg.style.display = "flex";
    modalBg.setAttribute("aria-hidden", "false");

    if (AI_SUGGEST) AI_SUGGEST.classList.add("hidden");

    if (prefill) {
      editId = prefill.id;
      if (NAME_INPUT)     NAME_INPUT.value     = prefill.name || "";
      if (CAT_INPUT)      CAT_INPUT.value      = prefill.category || "";
      if (DOSAGE_INPUT)   DOSAGE_INPUT.value   = prefill.dosage || "";
      if (QUANTITY_INPUT) QUANTITY_INPUT.value = prefill.quantity || "";
      if (EXPIRY_INPUT)   EXPIRY_INPUT.value   = prefill.expiry || "";
      if (LOCATION_INPUT) LOCATION_INPUT.value = prefill.location || "";
    } else {
      editId = null;
      form && form.reset();
    }
  }
  function closeModal() {
    if (!modalBg) return;
    modalBg.classList.add("hidden");
    modalBg.style.display = "none";
    modalBg.setAttribute("aria-hidden", "true");
    editId = null;
  }

  if (btnAddOpen) btnAddOpen.addEventListener("click", () => openModal("Add Medicine"));
  if (btnClose)   btnClose.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); closeModal(); });
  if (modalBg)    modalBg.addEventListener("mousedown", (e) => { if (modalDialog && !modalDialog.contains(e.target)) closeModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

  // Expose for quick console test
  window.__modalDebug = { openModal, closeModal };

  /* ========== AI: Universal Sentence Encoder (offline) ========== */
  let useModel = null;
  let aiReady = false;
  const EMB = { texts: [], vecs: [] };
  const BASE_DB = [
    { name: "Paracetamol", category: "Pain Relief" },
    { name: "Ibuprofen", category: "Pain Relief" },
    { name: "Amoxicillin", category: "Antibiotic" },
    { name: "Azithromycin", category: "Antibiotic" },
    { name: "Cetirizine", category: "Allergy / Skin" },
    { name: "Vitamin C", category: "Vitamins & Supplements" },
    { name: "Omeprazole", category: "Digestive" },
    { name: "Saline", category: "First Aid" }
  ];

  function cosine(a, b) {
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) {
      const x = a[i] || 0, y = b[i] || 0;
      dot += x * y; na += x * x; nb += y * y;
    }
    return (!na || !nb) ? 0 : dot / (Math.sqrt(na) * Math.sqrt(nb));
  }

  /* ========== ✨ Embedding cache + dynamic index ========== */
  const LS_EMB = "med_embeddings_v1";         // { "textLower": [vector] }
  let embCache = JSON.parse(localStorage.getItem(LS_EMB) || "{}");

  function saveEmbCache() {
    const keys = Object.keys(embCache);
    if (keys.length > 500) {
      keys.slice(0, keys.length - 500).forEach(k => delete embCache[k]);
    }
    localStorage.setItem(LS_EMB, JSON.stringify(embCache));
  }

  async function embedText(text) {
    const key = (text || "").toLowerCase();
    if (!key) return [];
    if (embCache[key]) return embCache[key];
    // eslint-disable-next-line no-undef
    const t = await useModel.embed([text]);
    const vec = (await t.array())[0];
    embCache[key] = vec;
    saveEmbCache();
    return vec;
  }

  async function rebuildIndex() {
    if (!useModel) return;

    const extraFromCorrections = Object.entries(corrections).map(([raw, fix]) =>
      `${fix.name || raw} ${fix.category || ""}`.trim()
    );
    const extraFromMeds = meds.map(m =>
      `${m.name || ""} ${m.category || ""}`.trim()
    ).filter(Boolean);

    const texts = [
      ...new Set([
        ...BASE_DB.map(d => `${d.name} ${d.category}`),
        ...extraFromCorrections,
        ...extraFromMeds
      ])
    ];

    EMB.texts = texts;
    EMB.vecs  = [];
    for (const tx of texts) {
      EMB.vecs.push(await embedText(tx));
    }
    console.log("Index rebuilt:", EMB.texts.length, "items");
  }

  async function loadAI() {
    try {
      // eslint-disable-next-line no-undef
      useModel = await use.load();

      EMB.texts = BASE_DB.map(d => `${d.name} ${d.category}`);
      EMB.vecs = [];
      for (const t of EMB.texts) EMB.vecs.push(await embedText(t));

      aiReady = true;
      if (AI_STATUS) AI_STATUS.textContent = "AI: ready";
      console.log("AI ready");

      await rebuildIndex();
    } catch (e) {
      aiReady = false;
      if (AI_STATUS) AI_STATUS.textContent = "AI: unavailable";
      console.warn("AI load failed", e);
    }
  }
  loadAI();

  /* ========== Learning corrections (raw → canonical) ========== */
  const LS_CORR = "med_corrections_v1";
  let corrections = JSON.parse(localStorage.getItem(LS_CORR) || "{}");
  function saveCorrections() { localStorage.setItem(LS_CORR, JSON.stringify(corrections)); }

  /* ========== Categorization & parsing utilities ========== */
  function autoCategory(text) {
    const t = (text || "").toLowerCase();
    if (/\b(amoxi|cillin|azithro|doxy|antibiotic)\b/.test(t)) return "Antibiotic";
    if (/\b(paracetamol|acetaminophen|ibuprofen|pain|analgesic)\b/.test(t)) return "Pain Relief";
    if (/\b(cough|cold|syrup|decongest)\b/.test(t)) return "Cough & Cold";
    if (/\b(vitamin|supplement|zinc|b12|d3)\b/.test(t)) return "Vitamins & Supplements";
    if (/\b(cream|ointment|antihistamine|allergy|cetirizine)\b/.test(t)) return "Allergy / Skin";
    if (/\b(omeprazole|antacid|digest|loperamide)\b/.test(t)) return "Digestive";
    if (/\b(metformin|insulin|bp|hypertension)\b/.test(t)) return "Chronic";
    return "Other";
  }
  function pickGradient(cat) {
    const map = {
      "Pain Relief": "linear-gradient(135deg,#60a5fa, rgba(255,255,255,.08))",
      "Antibiotic": "linear-gradient(135deg,#fb7185, rgba(255,255,255,.08))",
      "Vitamins & Supplements": "linear-gradient(135deg,#7c3aed, rgba(255,255,255,.08))",
      "Cough & Cold": "linear-gradient(135deg,#34d399, rgba(255,255,255,.08))",
      "Digestive": "linear-gradient(135deg,#f59e0b, rgba(255,255,255,.08))",
      "Allergy / Skin": "linear-gradient(135deg,#a78bfa, rgba(255,255,255,.08))",
      "Chronic": "linear-gradient(135deg,#22c55e, rgba(255,255,255,.08))",
      "Other": "linear-gradient(135deg,#94a3b8, rgba(255,255,255,.08))",
    };
    return map[cat] || map.Other;
  }
  function toISO(s) {
    try {
      const parts = s.split(/[\/\-]/).map(x => x.trim());
      if (parts.length !== 3) return "";
      let [a, b, c] = parts;
      if (c.length === 2) c = (Number(c) > 50 ? "19" : "20") + c;
      const dt = new Date(`${c}-${b.padStart(2, "0")}-${a.padStart(2, "0")}`);
      return isNaN(dt) ? "" : dt.toISOString().slice(0, 10);
    } catch { return ""; }
  }
  function badgeText(m) {
    const d = daysUntil(m.expiry);
    if (d <= 0) return "Expired";
    if (d <= 30) return `${d}d`;
    return "OK";
  }

  /* ========== ✨ Tiny animation helpers ========== */
  function animateInCard(el) {
    if (!el) return;
    el.style.willChange = "transform, opacity";
    el.style.transform = "translateY(8px) scale(0.98)";
    el.style.opacity = "0";
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        el.style.transition = "transform .18s ease, opacity .18s ease, box-shadow .18s ease";
        el.style.transform = "translateY(0) scale(1)";
        el.style.opacity = "1";
      });
    });
    setTimeout(() => {
      el.style.willChange = "";
      el.style.transition = "";
    }, 220);
  }

  function animateOutCard(el, then) {
    if (!el) { then && then(); return; }
    el.style.willChange = "transform, opacity, height, margin";
    const h = el.getBoundingClientRect().height;
    el.style.height = h + "px";
    el.style.overflow = "hidden";
    requestAnimationFrame(() => {
      el.style.transition = "transform .16s ease, opacity .16s ease, height .2s ease, margin .2s ease";
      el.style.transform = "translateY(8px)";
      el.style.opacity = "0";
      el.style.marginTop = "0px";
      el.style.marginBottom = "0px";
      el.style.height = "0px";
    });
    setTimeout(() => {
      then && then();
    }, 220);
  }

  /* ========== Snackbar (Undo) ========== */
  let undoTimer = null;
  let lastDeleted = null;       // single item
  let lastDeletedIndex = -1;

  function ensureSnackbar() {
    if (document.getElementById("snackbar")) return;
    const style = document.createElement("style");
    style.textContent = `
      #snackbar {
        position: fixed; left: 50%; transform: translateX(-50%);
        bottom: 16px; z-index: 99999;
        background: #0f172a; color: #e5f0ff;
        border: 1px solid #334155; border-radius: 10px;
        display: flex; gap: 10px; align-items: center;
        padding: 10px 14px; box-shadow: 0 12px 26px rgba(0,0,0,.35);
        font-family: system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif;
        opacity: 0; pointer-events: none; transition: opacity .18s ease, transform .18s ease;
      }
      #snackbar.show { opacity: 1; pointer-events: auto; transform: translate(-50%, 0); }
      #snackbar .msg { font-size: 14px; }
      #snackbar .action {
        cursor: pointer; border: 0; background: #0ea5e9; color: #fff; font-weight: 600;
        padding: 8px 12px; border-radius: 999px;
      }
      #snackbar .action:hover { background:#38bdf8; }
      #snackbar .close {
        background: transparent; border: 0; color:#94a3b8; cursor:pointer; font-size:16px;
      }
    `;
    document.head.appendChild(style);

    const bar = document.createElement("div");
    bar.id = "snackbar";
    bar.innerHTML = `
      <span class="msg"></span>
      <button class="action">Undo</button>
      <button class="close" aria-label="Close">✕</button>
    `;
    document.body.appendChild(bar);

    bar.querySelector(".close").addEventListener("click", hideSnackbar);
  }

  function showSnackbar(message, onUndo, timeoutMs = 5000) {
    ensureSnackbar();
    const bar = document.getElementById("snackbar");
    const msg = bar.querySelector(".msg");
    const act = bar.querySelector(".action");

    msg.textContent = message || "Deleted";
    act.onclick = () => { hideSnackbar(); onUndo && onUndo(); };

    clearTimeout(undoTimer);
    bar.classList.add("show");

    undoTimer = setTimeout(() => {
      hideSnackbar();
      // when time passes, we drop the lastDeleted references
      lastDeleted = null;
      lastDeletedIndex = -1;
    }, timeoutMs);
  }

  function hideSnackbar() {
    const bar = document.getElementById("snackbar");
    if (!bar) return;
    bar.classList.remove("show");
    clearTimeout(undoTimer);
  }

  // Keyboard Undo (Ctrl/Cmd + Z)
  document.addEventListener("keydown", (e) => {
    const isMac = navigator.platform.toUpperCase().includes("MAC");
    const combo = isMac ? e.metaKey && e.key.toLowerCase() === "z"
                        : e.ctrlKey && e.key.toLowerCase() === "z";
    if (combo && lastDeleted) {
      e.preventDefault();
      const restore = lastDeleted; const pos = lastDeletedIndex;
      lastDeleted = null; lastDeletedIndex = -1;
      hideSnackbar();
      meds.splice(Math.max(0, pos), 0, restore);
      save(); render();
      // animate re-appeared card
      queueMicrotask(() => {
        const first = document.querySelector(".med-card");
        animateInCard(first);
      });
    }
  });

  /* ========== Render inventory ========== */
  function render() {
    const q = (searchEl && searchEl.value || "").toLowerCase().trim();
    if (!listEl) return;

    const frag = document.createDocumentFragment();

    const filtered = meds.filter(m => {
      if (!q) return true;
      return (m.name || "").toLowerCase().includes(q) ||
             (m.category || "").toLowerCase().includes(q) ||
             (m.location || "").toLowerCase().includes(q);
    });

    filtered.forEach(m => frag.appendChild(renderCard(m)));

    listEl.innerHTML = "";
    listEl.appendChild(frag);

    // Stats
    if (subtitle)       subtitle.textContent = `${meds.length} items • ${new Set(meds.map(x => x.category)).size} categories`;
    if (totalCount)     totalCount.textContent = meds.length;
    if (expiringCount)  expiringCount.textContent = meds.filter(m => { const d = daysUntil(m.expiry); return d <= 30 && d >= 0; }).length;
    if (lowCount)       lowCount.textContent = meds.filter(m => { const n = parseInt((m.quantity || "").replace(/\D/g, "")) || 9999; return n <= lowThreshold; }).length;
    if (thresholdLabel) thresholdLabel.textContent = lowThreshold;
    if (corrCountEl)    corrCountEl.textContent = `Learned corrections: ${Object.keys(corrections).length}`;
  }

  function renderCard(m) {
    const tplEl = document.getElementById("cardT");
    if (!tplEl) return document.createTextNode("");
    const tpl = tplEl.content.cloneNode(true);
    const root = tpl.querySelector(".med-card");

    const pill = tpl.querySelector(".pill");
    if (pill) pill.style.background = pickGradient(m.category);

    const nameEl = tpl.querySelector(".name");
    if (nameEl) nameEl.textContent = m.name;

    const sub = tpl.querySelector(".sub");
    if (sub) sub.textContent = [m.dosage, m.quantity, m.location].filter(Boolean).join(" · ");

    const badge = tpl.querySelector(".badge");
    if (badge) badge.textContent = badgeText(m);

    const editBtn = tpl.querySelector(".edit");
    const delBtn  = tpl.querySelector(".del");

    if (editBtn) editBtn.addEventListener("click", () => openModal("Edit Medicine", m));

    if (delBtn)  delBtn.addEventListener("click", () => {
      // Capture current absolute index of this item within meds
      const indexInMeds = meds.findIndex(x => x.id === m.id);

      // Animate out, then remove and show snackbar
      queueMicrotask(() => {
        const containerCards = [...document.querySelectorAll(".med-card")];
        const idx = containerCards.findIndex(c => {
          const name = c.querySelector(".name")?.textContent;
          const subTxt = c.querySelector(".sub")?.textContent;
          return name === m.name && subTxt === [m.dosage, m.quantity, m.location].filter(Boolean).join(" · ");
        });
        const el = containerCards[idx];

        animateOutCard(el, () => {
          // Save deleted for undo
          lastDeleted = m;
          lastDeletedIndex = indexInMeds;

          // Remove from list and persist
          meds = meds.filter(x => x.id !== m.id);
          save();
          render();

          // Show snackbar with Undo
          showSnackbar(`Deleted “${m.name}”`, () => {
            if (!lastDeleted) return;
            const restore = lastDeleted; const pos = lastDeletedIndex;
            lastDeleted = null; lastDeletedIndex = -1;
            meds.splice(Math.max(0, pos), 0, restore);
            save(); render();
            // animate re-appeared card
            queueMicrotask(() => {
              const first = document.querySelector(".med-card");
              animateInCard(first);
            });
          });
        });
      });
    });

    // Animate in after inserted to DOM
    queueMicrotask(() => {
      const cardEls = document.querySelectorAll(".med-card");
      const el = cardEls[cardEls.length - 1];
      animateInCard(el);
    });

    // Press ripple feedback
    if (root) {
      root.addEventListener("mousedown", () => root.style.transform = "scale(0.98)");
      root.addEventListener("mouseup",   () => root.style.transform = "");
      root.addEventListener("mouseleave",() => root.style.transform = "");
    }

    return tpl;
  }

  if (searchEl) searchEl.addEventListener("input", render);

  /* ========== AI Suggestions (Name/Category) with learning ========== */
  let nameSuggestTimer = null;
  let lastRawName = "";
  let lastAISuggestion = null; // {name, category, score}

  if (NAME_INPUT) {
    NAME_INPUT.addEventListener("input", () => {
      lastRawName = NAME_INPUT.value.trim();
      if (!aiReady) { AI_SUGGEST && AI_SUGGEST.classList.add("hidden"); return; }
      clearTimeout(nameSuggestTimer);
      const text = NAME_INPUT.value.trim();
      if (!text) { AI_SUGGEST && AI_SUGGEST.classList.add("hidden"); lastAISuggestion = null; return; }
      nameSuggestTimer = setTimeout(() => doAISuggest(text), 300);
    });
  }

  async function doAISuggest(rawText) {
    try {
      const clean = rawText.replace(/\s+/g, " ").trim();
      const key = clean.toLowerCase();

      // 1) Learned correction
      if (corrections[key]) {
        const sName = corrections[key].name;
        const sCat  = corrections[key].category || autoCategory(sName);
        lastAISuggestion = { name: sName, category: sCat, score: 1 };
        if (AI_SUGGEST) {
          AI_SUGGEST.textContent = `AI: ${sName} • ${sCat} (100%) — click to accept`;
          AI_SUGGEST.classList.remove("hidden");
          AI_SUGGEST.onclick = () => {
            if (NAME_INPUT) NAME_INPUT.value = sName;
            if (CAT_INPUT && !CAT_INPUT.value) CAT_INPUT.value = sCat;
            AI_SUGGEST.classList.add("hidden");
          };
        }
        return;
      }

      // 2) Semantic suggestion using grown index
      const qVec = await embedText(clean);
      const scores = EMB.vecs.map((v, i) => ({ i, score: cosine(qVec, v) }))
                             .sort((a,b) => b.score - a.score)
                             .slice(0, 3);

      const top = scores[0];
      if (top && top.score >= 0.72) {
        const txt  = EMB.texts[top.i];
        const sCat = autoCategory(txt);
        const sName = clean; // keep user’s name; refine category

        lastAISuggestion = { name: sName, category: sCat, score: top.score };

        if (AI_SUGGEST) {
          AI_SUGGEST.textContent = `AI: ${sName} • ${sCat} (${Math.round(top.score * 100)}%) — click to accept`;
          AI_SUGGEST.classList.remove("hidden");
          AI_SUGGEST.onclick = () => {
            if (NAME_INPUT) NAME_INPUT.value = sName;
            if (CAT_INPUT && !CAT_INPUT.value) CAT_INPUT.value = sCat;
            AI_SUGGEST.classList.add("hidden");
          };
        }
      } else {
        lastAISuggestion = null;
        AI_SUGGEST && AI_SUGGEST.classList.add("hidden");
      }
    } catch (e) {
      console.warn("AI suggest failed", e);
      lastAISuggestion = null;
      AI_SUGGEST && AI_SUGGEST.classList.add("hidden");
    }
  }

  /* ========== Form submit (Add/Edit) with learning + index refresh + ✨ animation highlight ========== */
  let keepOpenAfterSave = false;
  if (btnAddMore) btnAddMore.addEventListener("click", () => { keepOpenAfterSave = true; form && form.requestSubmit(); });

  if (form) form.addEventListener("submit", async (e) => {
    e.preventDefault();

    const m = {
      id: editId || uid(),
      name: NAME_INPUT ? NAME_INPUT.value.trim() : "",
      category: (CAT_INPUT && CAT_INPUT.value.trim()) ||
                autoCategory(`${NAME_INPUT ? NAME_INPUT.value : ""} ${DOSAGE_INPUT ? DOSAGE_INPUT.value : ""}`),
      dosage:    DOSAGE_INPUT ? DOSAGE_INPUT.value.trim() : "",
      quantity:  QUANTITY_INPUT ? QUANTITY_INPUT.value.trim() : "",
      expiry:    (EXPIRY_INPUT && EXPIRY_INPUT.value) || "",
      location:  LOCATION_INPUT ? LOCATION_INPUT.value.trim() : "",
      createdAt: editId ? (meds.find(x => x.id === editId)?.createdAt || nowISO()) : nowISO()
    };
    if (!m.name) { alert("Name is required"); return; }

    // Learn if user overrode AI suggestion
    if (lastAISuggestion && lastRawName) {
      const suggested = lastAISuggestion.name.toLowerCase();
      const finalName = (m.name || "").toLowerCase();
      if (suggested !== finalName) {
        const key = lastRawName.toLowerCase();
        corrections[key] = { name: m.name, category: m.category || "" };
        saveCorrections();
        await rebuildIndex();
        if (corrCountEl) corrCountEl.textContent = `Learned corrections: ${Object.keys(corrections).length}`;
      }
    }

    if (editId) meds = meds.map(x => (x.id === editId ? m : x));
    else meds.unshift(m);

    save();
    render();

    // ✨ Highlight the newly added/edited first card
    queueMicrotask(() => {
      const first = document.querySelector(".med-card");
      if (first) {
        first.style.boxShadow = "0 0 0 0 rgba(14,165,233,0.65)";
        first.style.transition = "box-shadow .5s ease";
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            first.style.boxShadow = "0 0 0 12px rgba(14,165,233,0)";
          });
        });
        setTimeout(() => { first.style.boxShadow = ""; first.style.transition = ""; }, 600);
      }
    });

    if (AI_SUGGEST) {
      if (!(CAT_INPUT && CAT_INPUT.value.trim())) {
        AI_SUGGEST.textContent = `Suggested category: ${m.category}`;
        AI_SUGGEST.classList.remove("hidden");
      } else {
        AI_SUGGEST.classList.add("hidden");
      }
    }

    await rebuildIndex();

    if (!keepOpenAfterSave) closeModal();
    keepOpenAfterSave = false;
  });

  /* ========== Export/Import/CSV/Clear ========== */
  if (btnExport) btnExport.addEventListener("click", () => {
    const data = JSON.stringify(meds, null, 2);
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "medicines.json"; a.click();
    URL.revokeObjectURL(url);
  });

  if (importFile) importFile.addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = async () => {
      try {
        const arr = JSON.parse(r.result);
        if (Array.isArray(arr)) {
          meds = [...arr, ...meds]; save(); render(); alert("Imported " + arr.length + " items");
          await rebuildIndex();
        } else alert("Invalid JSON file");
      } catch { alert("Failed to parse file"); }
    };
    r.readAsText(f);
  });

  if (btnExportCSV) btnExportCSV.addEventListener("click", () => {
    if (!meds.length) { alert("No data"); return; }
    const keys = ["name", "category", "dosage", "quantity", "expiry", "location", "createdAt"];
    const csv = [keys.join(",")].concat(
      meds.map(m => keys.map(k => `"${(m[k] || "").toString().replace(/"/g, '""')}"`).join(","))
    ).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "medicines.csv"; a.click();
    URL.revokeObjectURL(url);
  });

  if (btnClearAll) btnClearAll.addEventListener("click", async () => {
    if (confirm("Clear all medicines?")) {
      meds = []; save(); render();
      await rebuildIndex();
      // Optional: you could implement bulk undo here (store a copy before clearing)
    }
  });

  /* ========== Voice add ========== */
  if (btnVoice) btnVoice.addEventListener("click", () => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) { alert("Speech recognition not supported in this browser"); return; }
    const r = new Recognition();
    r.lang = "en-US"; r.interimResults = false;

    btnVoice.textContent = "Listening…";
    r.onend = () => btnVoice.textContent = "🎙️ Voice";
    r.onresult = (ev) => {
      const s = ev.results[0][0].transcript;
      const m = quickParseOneLine(s);
      if (m) { meds.unshift(m); save(); render(); animateNewFirstCard(); rebuildIndex(); }
    };
    r.start();
  });

  function animateNewFirstCard() {
    queueMicrotask(() => {
      const first = document.querySelector(".med-card");
      animateInCard(first);
    });
  }

  /* ========== Quick parse (textarea) ========== */
  if (btnQuickParse) btnQuickParse.addEventListener("click", async () => {
    const raw = (quickText && quickText.value || "").trim();
    if (!raw) { alert("Paste some text first"); return; }
    const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    let added = 0;
    for (const line of lines) {
      const m = quickParseOneLine(line);
      if (m) { meds.unshift(m); added++; }
    }
    if (added) { save(); render(); animateNewFirstCard(); alert("Imported " + added + " item(s)"); await rebuildIndex(); }
    else alert("Nothing recognized.");
  });

  function quickParseOneLine(line) {
    const dosageMatch = line.match(/\b\d+\s?(mg|ml|g|mcg|iu)\b/i);
    const qtyMatch    = line.match(/(\b\d+\s?(tabs|tablets|pills|caps|capsules|ml)\b)/i);
    const dateMatch   = line.match(/(\d{1,2}[\/\-]\d{1,2}[\/\-](?:\d{2}|\d{4}))/);

    let name = line.split(/,|-|\|/)[0].trim();
    if (dosageMatch) name = name.replace(dosageMatch[0], "").trim();

    const m = {
      id: uid(),
      name: capitalize(name),
      category: autoCategory(line),
      dosage:  dosageMatch ? dosageMatch[0] : "",
      quantity: qtyMatch ? qtyMatch[0] : "",
      expiry:  dateMatch ? toISO(dateMatch[0]) : "",
      location: "",
      createdAt: nowISO()
    };

    // AI refine in background
    if (aiReady && m.name) {
      aiRefine(m).then(refined => {
        if (refined) { Object.assign(m, refined); save(); render(); }
      }).catch(() => {});
    }
    return m.name ? m : null;
  }

  async function aiRefine(m) {
    try {
      const clean = `${m.name} ${m.dosage}`.trim();
      const qVec = await embedText(clean);
      const hits = EMB.vecs.map((v, i) => ({ i, score: cosine(qVec, v) }))
                           .sort((a,b) => b.score - a.score)
                           .slice(0, 3);
      const top = hits[0];
      if (top && top.score >= 0.72) {
        const txt = EMB.texts[top.i];
        const sCat = autoCategory(txt);
        return { name: m.name, category: sCat }; // keep user name, refine category
      }
      return null;
    } catch (e) { return null; }
  }

  /* ========== OCR from image (Tesseract.js) ========== */
  if (imgFile) imgFile.addEventListener("change", (e) => {
    const f = e.target.files[0]; if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = async () => {
        const oc = document.createElement("canvas"), ctx = oc.getContext("2d");
        oc.width = img.width; oc.height = img.height;
        ctx.drawImage(img, 0, 0);

        // light grayscale/contrast
        const data = ctx.getImageData(0, 0, oc.width, oc.height); const d = data.data;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          let gray = (r + g + b) / 3; gray = Math.min(255, Math.max(0, (gray - 128) * 1.15 + 128));
          d[i] = d[i + 1] = d[i + 2] = gray;
        }
        ctx.putImageData(data, 0, 0);

        oc.toBlob(async (blob) => {
          // eslint-disable-next-line no-undef
          const worker = Tesseract.createWorker();
          await worker.load(); await worker.loadLanguage('eng'); await worker.initialize('eng');
          const { data: { text } } = await worker.recognize(blob);
          await worker.terminate();

          const lines = (text || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
          let added = 0;
          for (const line of lines) {
            const m = quickParseOneLine(line);
            if (m) { meds.unshift(m); added++; }
          }
          if (added) { save(); render(); animateNewFirstCard(); alert("Imported " + added + " item(s)"); await rebuildIndex(); }
          else alert("Nothing recognized from image.");
        }, 'image/png');
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(f);
  });

  /* ========== Initialize ========== */
  render();
})();
