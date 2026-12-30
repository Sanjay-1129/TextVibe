(function () {
  "use strict";

  var EMO = {
    sadness:  { label: "Sadness",  ico: "\uD83C\uDF27\uFE0F" },
    joy:      { label: "Joy",      ico: "\uD83D\uDE0A" },
    love:     { label: "Love",     ico: "\uD83D\uDC96" },
    anger:    { label: "Anger",    ico: "\uD83D\uDE21" },
    fear:     { label: "Fear",     ico: "\uD83D\uDE28" },
    surprise: { label: "Surprise", ico: "\uD83D\uDE2E" }
  };

  var EXAMPLES_BY_EMO = {
    sadness: "I feel so lonely and heartbroken today",
    joy: "I am so happy, I got the job!",
    love: "I love my family more than anything",
    anger: "This makes me furious, I hate waiting",
    fear: "I am scared of what might happen next",
    surprise: "Wow, I did not see that coming at all!"
  };

  var SAMPLE_BATCH = [
    "I feel so lonely and heartbroken today",
    "I am so happy, I got the job!",
    "I love my family more than anything",
    "This makes me furious, I hate waiting",
    "I am scared of what might happen next",
    "Wow, I did not see that coming at all!"
  ].join("\n");

  var HIST_KEY_PREFIX = "emo_history_v1_";
  var THEME_KEY = "emo_theme_v1";
  var HIST_CAP = 200;
  var HIST_DISPLAY = 10;
  var BATCH_MAX = 50;

  var model = window.EMOTION_MODEL;
  var metrics = window.EMOTION_METRICS || {};
  var auth = window.TextVibeAuth;
  var currentSession = null;
  var histCache = [];
  var lastFocusedBeforeModal = null;
  var showAllHistory = false;
  var lastBatchRows = [];
  var liveTimer = null;

  var $ = function (id) { return document.getElementById(id); };

  // Shell & analyzer refs
  var landingScreen = $("landing-screen");
  var authScreen = $("auth-screen");
  var appShell = $("app-shell");
  var loginView = $("login-view");
  var registerView = $("register-view");
  var input = $("input");
  var resultBox = $("result");
  var navToggle = $("nav-toggle");
  var navMenu = $("nav-menu");
  var confirmModal = $("confirm-modal");
  var profileModal = $("profile-modal");
  var adminModal = $("admin-modal");
  var shortcutsModal = $("shortcuts-modal");
  var toastRegion = $("toast-region");
  var liveToggle = $("live-toggle");

  // Mode tab refs
  var tabSingle = $("tab-single");
  var tabCompare = $("tab-compare");
  var tabBatch = $("tab-batch");
  var panelSingle = $("panel-single");
  var panelCompare = $("panel-compare");
  var panelBatch = $("panel-batch");

  // Compare refs
  var cmpA = $("cmp-a");
  var cmpB = $("cmp-b");
  var cmpResults = $("cmp-results");

  // Batch refs
  var batchInput = $("batch-input");
  var batchCounter = $("batch-counter");
  var batchSummary = $("batch-summary");
  var batchResultsCard = $("batch-results-card");
  var batchTbody = $("batch-tbody");
  var batchSave = $("batch-save");

  // History insights & timeline refs
  var histInsights = $("hist-insights");
  var histTimelineWrap = $("hist-timeline-wrap");
  var histTimeline = $("hist-timeline");

  // History filter refs
  var histSearch = $("hist-search");
  var histFilter = $("hist-filter");
  var histFooter = $("hist-footer");
  var histCountNote = $("hist-count-note");
  var histToggleAll = $("hist-toggle-all");
  var histHeading = $("hist-heading");

  // Login refs
  var loginForm = $("login-form");
  var loginId = $("login-identifier");
  var loginPw = $("login-password");
  var loginStay = $("login-stay");
  var loginError = $("login-error");
  var loginSubmit = $("login-submit");

  // Register refs
  var regForm = $("register-form");
  var regError = $("reg-error");
  var regSubmit = $("reg-submit");
  var regFields = {
    name: { input: $("reg-name"), err: $("reg-name-err") },
    email: { input: $("reg-email"), err: $("reg-email-err") },
    username: { input: $("reg-username"), err: $("reg-username-err") },
    password: { input: $("reg-password"), err: $("reg-password-err") },
    confirmPassword: { input: $("reg-confirm"), err: $("reg-confirm-err") }
  };
  var regTouched = {
    name: false,
    email: false,
    username: false,
    password: false,
    confirmPassword: false
  };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function pct(x) {
    return (x * 100).toFixed(1) + "%";
  }

  function getInitials(name, username) {
    var src = String(name || username || "U").trim();
    var parts = src.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return src.slice(0, 2).toUpperCase();
  }

  function formatRelativeTime(iso) {
    if (!iso) return "";
    var then = Date.parse(iso);
    if (isNaN(then)) return "";
    var diffSec = Math.floor((Date.now() - then) / 1000);
    if (diffSec < 45) return "Just now";
    if (diffSec < 3600) return Math.floor(diffSec / 60) + "m ago";
    if (diffSec < 86400) return Math.floor(diffSec / 3600) + "h ago";
    try {
      return new Date(then).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    } catch (e) {
      return iso.slice(0, 10);
    }
  }

  // Safely escape a CSV cell and guard against spreadsheet formula injection
  function csvCell(val) {
    var s = String(val == null ? "" : val);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function downloadFile(filename, content, mimeType) {
    var blob = new Blob([content], { type: mimeType });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /* -----------------------------------------
     Theme manager (Bright / Dark mode switch)
     ----------------------------------------- */
  function getThemeMode() {
    try {
      var saved = localStorage.getItem(THEME_KEY);
      if (saved === "light" || saved === "dark") return saved;
    } catch (e) {}
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }

  function applyTheme(mode, persist) {
    var resolved = mode === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", resolved);
    if (persist) {
      try { localStorage.setItem(THEME_KEY, resolved); } catch (e) {}
    }
    var meta = $("meta-theme-color");
    if (meta) {
      meta.setAttribute("content", resolved === "dark" ? "#0c0a09" : "#6e1d2d");
    }
    document.querySelectorAll("[data-theme-set]").forEach(function (btn) {
      var isActive = btn.getAttribute("data-theme-set") === resolved;
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
    });
  }

  document.querySelectorAll("[data-theme-set]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var next = btn.getAttribute("data-theme-set") === "dark" ? "dark" : "light";
      applyTheme(next, true);
      showToast(next === "dark" ? "Dark mode enabled." : "Bright mode enabled.", "info");
    });
  });

  /* -----------------------------------------
     Toasts
     ----------------------------------------- */
  function showToast(message, type) {
    var toast = document.createElement("div");
    toast.className = "toast toast-" + (type || "info");

    var text = document.createElement("span");
    text.textContent = message;

    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn-icon";
    closeBtn.setAttribute("aria-label", "Dismiss notification");
    closeBtn.style.width = "28px";
    closeBtn.style.height = "28px";
    closeBtn.textContent = "\u00D7";

    var removed = false;
    function dismiss() {
      if (removed) return;
      removed = true;
      toast.remove();
    }

    closeBtn.addEventListener("click", dismiss);
    toast.appendChild(text);
    toast.appendChild(closeBtn);
    toastRegion.appendChild(toast);

    window.setTimeout(dismiss, 3600);
  }

  /* -----------------------------------------
     Per-user history storage (Neon PostgreSQL or localStorage)
     ----------------------------------------- */
  function getHistoryKey() {
    if (!currentSession || !currentSession.username) return null;
    return HIST_KEY_PREFIX + currentSession.username.toLowerCase();
  }

  function loadHist() {
    if (auth.isServerMode && auth.isServerMode()) {
      return histCache.slice();
    }
    var key = getHistoryKey();
    if (!key) return [];
    try {
      var parsed = JSON.parse(localStorage.getItem(key));
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveHist(h) {
    if (auth.isServerMode && auth.isServerMode()) {
      histCache = h.slice(0, HIST_CAP);
      return;
    }
    var key = getHistoryKey();
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify(h));
    } catch (e) {}
  }

  async function refreshHistoryFromServer() {
    if (!auth.isServerMode || !auth.isServerMode()) {
      renderHistory();
      return;
    }
    try {
      var rows = await auth.fetchHistory();
      histCache = Array.isArray(rows) ? rows : [];
    } catch (e) {
      histCache = [];
    }
    renderHistory();
  }

  function appendHistoryEntries(entries) {
    if (!entries.length) return;
    if (auth.isServerMode && auth.isServerMode()) {
      auth.saveHistoryEntries(entries).then(function (saved) {
        if (Array.isArray(saved) && saved.length) {
          histCache = saved.concat(histCache).slice(0, HIST_CAP);
          renderHistory();
        }
      }, function () {
        showToast("Could not save analysis to database.", "error");
      });
      return;
    }
    var h = loadHist();
    var combined = entries.concat(h).slice(0, HIST_CAP);
    saveHist(combined);
    renderHistory();
  }

  /* -----------------------------------------
     Safe inline word highlighting in quotes
     ----------------------------------------- */
  function highlightQuote(text, words) {
    var weights = {};
    (words || []).forEach(function (w) {
      // Match single-word terms directly; bigrams stay in the explanation chips
      if (w.term && w.term.indexOf(" ") === -1) {
        weights[w.term.toLowerCase()] = w.weight;
      }
    });
    if (!Object.keys(weights).length) return esc(text);

    // Split keeping non-letter tokens intact so formatting and punctuation are preserved
    var parts = String(text).split(/([A-Za-z']+)/);
    return parts.map(function (part) {
      if (!/[A-Za-z]/.test(part)) return esc(part);
      var key = part.toLowerCase().replace(/'/g, "");
      if (Object.prototype.hasOwnProperty.call(weights, key)) {
        var w = weights[key];
        var cls = w >= 0 ? "hl-pos" : "hl-neg";
        return '<span class="' + cls + '" title="Contribution ' + w.toFixed(3) + '">' + esc(part) + '</span>';
      }
      return esc(part);
    }).join("");
  }

  /* -----------------------------------------
     Empty result template
     ----------------------------------------- */
  function resetResultPanel() {
    if (!model) {
      resultBox.innerHTML =
        '<div class="notice err" role="alert">The model file could not be loaded. Keep model.js in the same folder as index.html.</div>';
      return;
    }
    resultBox.innerHTML =
      '<div class="result-empty">' +
      '<div class="empty-ico" aria-hidden="true">' +
      '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>' +
      '</svg></div>' +
      '<p><strong>No result yet</strong></p>' +
      '<p class="small">Enter a message or pick an example to see the predicted emotion and score breakdown.</p>' +
      '</div>';
  }

  /* -----------------------------------------
     Vocabulary Coverage & OOV Token Inspector
     (read-only inspection of engine.tokenize + model.vocab)
     ----------------------------------------- */
  function buildOovInspector(text, coverage) {
    if (!model || !model.vocab || !window.EmotionEngine.tokenize) return "";
    var tk = window.EmotionEngine.tokenize(text);
    var seen = {};
    var known = [];
    var unknown = [];
    tk.unigrams.forEach(function (w) {
      if (seen[w]) return;
      seen[w] = true;
      if (Object.prototype.hasOwnProperty.call(model.vocab, w)) {
        known.push(w);
      } else {
        unknown.push(w);
      }
    });
    var pctCov = Math.round(coverage * 100);
    var knownHtml = known.length
      ? known.map(function (w) { return '<span class="tok-chip tok-known">' + esc(w) + '</span>'; }).join("")
      : '<span class="small">None</span>';
    var unkHtml = unknown.length
      ? unknown.map(function (w) { return '<span class="tok-chip tok-oov" title="Not in training vocabulary">' + esc(w) + '</span>'; }).join("")
      : '<span class="small">All words recognized.</span>';
    return '<details class="oov-details">' +
      '<summary><span>Vocabulary coverage</span><span class="small">' + pctCov + '% &middot; ' + unknown.length + ' unknown</span></summary>' +
      '<div class="oov-body">' +
      '<div class="cov-track"><div class="cov-fill" style="width:' + pctCov + '%"></div></div>' +
      '<div class="small"><strong>Recognized (' + known.length + ')</strong></div>' +
      '<div class="tok-list">' + knownHtml + '</div>' +
      '<div class="small" style="margin-top:4px"><strong>Out-of-vocabulary / ignored (' + unknown.length + ')</strong></div>' +
      '<div class="tok-list">' + unkHtml + '</div>' +
      '</div></details>';
  }

  /* -----------------------------------------
     Single-message emotion analysis
     ----------------------------------------- */
  function renderResult(text, r, isPreview) {
    if (r.status !== "ok") {
      var msg = r.message || "Please try again.";
      resultBox.innerHTML =
        '<div class="notice err" role="alert">' + esc(msg) + '</div>' +
        (r.coverage === 0 || r.status === "no_known_words"
          ? '<p class="small">Tip: try everyday words such as &ldquo;happy&rdquo;, &ldquo;sad&rdquo;, &ldquo;angry&rdquo;, &ldquo;scared&rdquo;, or &ldquo;love&rdquo;.</p>'
          : "");
      return;
    }

    var e = EMO[r.emotion];
    var runnerUp = r.scores[1] ? EMO[r.scores[1].emotion].label : "\u2014";
    var emoCls = "emo-" + r.emotion;
    var badge = r.uncertain
      ? '<span class="badge badge-warn">Uncertain</span>'
      : '<span class="badge badge-ok">Confident</span>';
    var previewTag = isPreview
      ? '<span class="badge" style="background:var(--surface-muted);color:var(--muted);border-color:var(--line)">Live preview</span>'
      : "";
    var hybridTag = r.adjusted
      ? '<span class="badge" style="background:var(--gold-soft);color:var(--gold);border-color:var(--line-strong)" title="Paired Linear SVM with everyday phrase & negation cues to resolve weak/uncertain scoring">Context-paired</span>'
      : "";

    var bars = r.scores.map(function (s) {
      var m = EMO[s.emotion];
      return '<div class="bar">' +
        '<span class="bar-label"><span aria-hidden="true">' + m.ico + '</span>' + m.label + '</span>' +
        '<div class="track"><div class="fill emo-' + s.emotion + '" style="width:' + (s.share * 100).toFixed(1) + '%"></div></div>' +
        '<span class="pct">' + pct(s.share) + '</span></div>';
    }).join("");

    var words = r.words.length ? r.words.map(function (w) {
      var cls = w.weight >= 0 ? "wpos" : "wneg";
      return '<span class="wchip ' + cls + '" title="Contribution ' + w.weight.toFixed(3) + '">' + esc(w.term) + '</span>';
    }).join("") : '<span class="small">No strong word signals.</span>';

    var threshold = model && typeof model.uncertain_margin === "number" ? model.uncertain_margin : 1.0;
    var notice = r.uncertain
      ? '<div class="notice">The top two emotions have close scores (gap ' + r.margin.toFixed(2) + ' &lt; ' + threshold.toFixed(2) + '), so treat this as a best guess.</div>'
      : "";
    var cov = r.coverage < 0.5
      ? '<div class="notice">Only ' + Math.round(r.coverage * 100) + '% of the words are known to the model, so this result is less reliable.</div>'
      : "";

    resultBox.innerHTML =
      '<div class="res-head">' +
      '<div class="res-ico ' + emoCls + '" aria-hidden="true">' + e.ico + '</div>' +
      '<div class="res-meta">' +
      '<div class="small">Predicted emotion</div>' +
      '<div class="res-emo-row"><div class="res-emo ' + emoCls + '">' + e.label + '</div>' + badge + hybridTag + previewTag + '</div>' +
      '</div></div>' +
      '<div class="quote">' + highlightQuote(text, r.words) + '</div>' +
      '<div class="margin-grid">' +
      '<div class="margin-box"><span>Top share</span><b>' + pct(r.scores[0].share) + '</b></div>' +
      '<div class="margin-box"><span>Runner-up</span><b>' + esc(runnerUp) + '</b></div>' +
      '<div class="margin-box"><span>Gap / Threshold</span><b>' + r.margin.toFixed(2) + ' / ' + threshold.toFixed(2) + '</b></div>' +
      '</div>' +
      notice + cov +
      '<div class="res-section">' +
      '<h3>Confidence by emotion</h3>' +
      '<p class="small">Relative score shares from the model. They are not calibrated probabilities.</p>' +
      '<div class="bars">' + bars + '</div>' +
      '</div>' +
      '<div class="res-section">' +
      '<h3>Words that influenced the result</h3>' +
      '<p class="small">Green words push toward <strong>' + e.label + '</strong>; red words push away from it.</p>' +
      '<div class="words">' + words + '</div>' +
      '</div>' +
      buildOovInspector(text, r.coverage) +
      '<div class="actions">' +
      '<button class="btn btn-secondary btn-sm" id="copy" type="button">Copy result</button>' +
      '<button class="btn btn-ghost btn-sm" id="copy-md" type="button">Copy Markdown</button>' +
      '<button class="btn btn-ghost btn-sm" id="print-report" type="button">Print / PDF</button>' +
      '</div>';

    var copyBtn = $("copy");
    if (copyBtn) {
      copyBtn.addEventListener("click", function () {
        var txt = e.label + " (" + pct(r.scores[0].share) + ") for: " + text;
        copyText(txt, copyBtn, "Copied", "Result copied to clipboard.");
      });
    }
    var copyMdBtn = $("copy-md");
    if (copyMdBtn) {
      copyMdBtn.addEventListener("click", function () {
        var md = "**Emotion:** " + e.label + " (" + pct(r.scores[0].share) + ", " +
          (r.uncertain ? "Uncertain" : "Confident") + ")\n> " + text.replace(/\n/g, "\n> ");
        copyText(md, copyMdBtn, "Copied MD", "Markdown summary copied.");
      });
    }
    var printBtn = $("print-report");
    if (printBtn) {
      printBtn.addEventListener("click", function () {
        var meta = $("print-meta");
        if (meta) {
          var who = currentSession ? " \u00B7 @" + currentSession.username : "";
          meta.textContent = "Generated locally on " + new Date().toLocaleString() + who;
        }
        window.print();
      });
    }
  }

  function copyText(txt, btn, doneLabel, toastMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () {
        if (btn) btn.textContent = doneLabel;
        showToast(toastMsg, "success");
      }, function () {
        showToast("Could not copy automatically.", "error");
      });
    } else {
      showToast("Clipboard access is unavailable in this browser.", "error");
    }
  }

  function analyze(options) {
    var opts = options || {};
    var save = opts.save !== false;
    if (!currentSession) return;
    if (!model) {
      resetResultPanel();
      return;
    }
    var text = input.value.trim();
    if (!text) {
      if (save) {
        renderResult("", { status: "invalid_input", message: "Please type a message first." }, false);
        input.focus();
      } else {
        resetResultPanel();
      }
      return;
    }
    var r = window.EmotionEngine.predict(model, text);
    renderResult(text, r, !save);
    if (save && r.status === "ok") {
      appendHistoryEntries([{
        t: new Date().toISOString(),
        text: text,
        emotion: r.emotion,
        uncertain: r.uncertain
      }]);
    }
  }

  /* -----------------------------------------
     Batch mode
     ----------------------------------------- */
  function getBatchLines() {
    return batchInput.value
      .split(/\r?\n/)
      .map(function (line) { return line.trim(); })
      .filter(Boolean);
  }

  function updateBatchCounter() {
    var lines = getBatchLines();
    batchCounter.textContent = Math.min(lines.length, BATCH_MAX) + " / " + BATCH_MAX + " lines" +
      (lines.length > BATCH_MAX ? " (extra lines ignored)" : "");
  }

  function switchMode(mode) {
    tabSingle.setAttribute("aria-selected", mode === "single" ? "true" : "false");
    tabCompare.setAttribute("aria-selected", mode === "compare" ? "true" : "false");
    tabBatch.setAttribute("aria-selected", mode === "batch" ? "true" : "false");
    panelSingle.hidden = mode !== "single";
    panelCompare.hidden = mode !== "compare";
    panelBatch.hidden = mode !== "batch";
  }

  /* -----------------------------------------
     A/B Draft Tone Comparator
     ----------------------------------------- */
  function updateCmpCounters() {
    $("cmp-a-cnt").textContent = cmpA.value.length + " / 2000";
    $("cmp-b-cnt").textContent = cmpB.value.length + " / 2000";
  }

  function runCompare() {
    if (!currentSession || !model) return;
    var aText = cmpA.value.trim();
    var bText = cmpB.value.trim();
    if (!aText || !bText) {
      cmpResults.innerHTML = '<div class="notice err" role="alert">Please enter both Draft A and Draft B to compare tones.</div>';
      cmpResults.hidden = false;
      return;
    }
    var ra = window.EmotionEngine.predict(model, aText);
    var rb = window.EmotionEngine.predict(model, bText);
    if (ra.status !== "ok" || rb.status !== "ok") {
      cmpResults.innerHTML = '<div class="notice err" role="alert">' +
        esc(ra.status !== "ok" ? "Draft A: " + (ra.message || "Could not classify.") : "Draft B: " + (rb.message || "Could not classify.")) +
        '</div>';
      cmpResults.hidden = false;
      return;
    }

    function miniCard(label, text, r) {
      var m = EMO[r.emotion];
      var conf = r.uncertain
        ? '<span class="badge badge-warn">Uncertain</span>'
        : '<span class="badge badge-ok">Confident</span>';
      return '<div class="card card-pad">' +
        '<div class="small" style="font-weight:600;margin-bottom:8px">' + label + '</div>' +
        '<div class="compare-mini-head">' +
        '<div class="compare-mini-ico emo-' + r.emotion + '" aria-hidden="true">' + m.ico + '</div>' +
        '<div><div class="res-emo-row"><span style="font-size:20px;font-weight:700" class="res-emo emo-' + r.emotion + '">' + m.label + '</span>' + conf + '</div>' +
        '<div class="small">Top share: ' + pct(r.scores[0].share) + ' &middot; Gap: ' + r.margin.toFixed(2) + '</div></div></div>' +
        '<div class="quote" style="margin-bottom:0">' + highlightQuote(text, r.words) + '</div>' +
        '</div>';
    }

    var mapA = {}, mapB = {};
    ra.scores.forEach(function (s) { mapA[s.emotion] = s.share; });
    rb.scores.forEach(function (s) { mapB[s.emotion] = s.share; });

    var rows = Object.keys(EMO).map(function (k) {
      var va = (mapA[k] || 0) * 100;
      var vb = (mapB[k] || 0) * 100;
      var diff = vb - va;
      var cls = Math.abs(diff) < 0.5 ? "delta-flat" : (diff > 0 ? "delta-up" : "delta-down");
      var sign = diff > 0.05 ? "+" : "";
      return '<tr>' +
        '<td><span class="bar-label"><span aria-hidden="true">' + EMO[k].ico + '</span>' + EMO[k].label + '</span></td>' +
        '<td class="num">' + va.toFixed(1) + '%</td>' +
        '<td class="num">' + vb.toFixed(1) + '%</td>' +
        '<td class="num"><span class="delta-badge ' + cls + '">' + sign + diff.toFixed(1) + ' pp</span></td>' +
        '</tr>';
    }).join("");

    var ea = EMO[ra.emotion], eb = EMO[rb.emotion];
    var shiftText = ra.emotion === rb.emotion
      ? 'Primary emotion remains <span class="pill emo-' + rb.emotion + '">' + eb.ico + ' ' + eb.label + '</span> (' +
        pct(ra.scores[0].share) + ' &rarr; ' + pct(rb.scores[0].share) + ').'
      : 'Primary emotion shifted from <span class="pill emo-' + ra.emotion + '">' + ea.ico + ' ' + ea.label + '</span> to ' +
        '<span class="pill emo-' + rb.emotion + '">' + eb.ico + ' ' + eb.label + '</span>.';

    cmpResults.innerHTML =
      '<div class="compare-grid">' +
      miniCard("Draft A (original)", aText, ra) +
      miniCard("Draft B (revised)", bText, rb) +
      '</div>' +
      '<div class="card card-pad">' +
      '<div class="card-title-row"><h3>Emotion shift breakdown</h3></div>' +
      '<div class="shift-callout">' + shiftText + '</div>' +
      '<div class="table-wrap"><table class="delta-table">' +
      '<thead><tr><th>Emotion</th><th style="text-align:right">Draft A</th><th style="text-align:right">Draft B</th><th style="text-align:right">Shift</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
      '</div>';
    cmpResults.hidden = false;
  }

  tabCompare.addEventListener("click", function () { switchMode("compare"); });
  cmpA.addEventListener("input", updateCmpCounters);
  cmpB.addEventListener("input", updateCmpCounters);
  $("cmp-sample").addEventListener("click", function () {
    cmpA.value = "I am furious about this delay and I hate waiting with no answers.";
    cmpB.value = "Thank you for your patience and help. I am happy we are making progress together!";
    updateCmpCounters();
    runCompare();
  });
  $("cmp-swap").addEventListener("click", function () {
    var tmp = cmpA.value;
    cmpA.value = cmpB.value;
    cmpB.value = tmp;
    updateCmpCounters();
    if (!cmpResults.hidden) runCompare();
  });
  $("cmp-clear").addEventListener("click", function () {
    cmpA.value = "";
    cmpB.value = "";
    updateCmpCounters();
    cmpResults.hidden = true;
    cmpResults.innerHTML = "";
    cmpA.focus();
  });
  $("cmp-run").addEventListener("click", runCompare);

  function runBatch() {
    if (!currentSession) return;
    if (!model) {
      batchSummary.innerHTML = '<div class="notice err" role="alert">The model file could not be loaded.</div>';
      return;
    }
    var lines = getBatchLines().slice(0, BATCH_MAX);
    if (!lines.length) {
      batchSummary.innerHTML = '<div class="notice err" role="alert">Paste at least one message (one per line) first.</div>';
      batchResultsCard.hidden = true;
      batchInput.focus();
      return;
    }

    var counts = {};
    var okEntries = [];
    lastBatchRows = lines.map(function (line, i) {
      var r = window.EmotionEngine.predict(model, line);
      if (r.status === "ok") {
        counts[r.emotion] = (counts[r.emotion] || 0) + 1;
        okEntries.push({
          t: new Date().toISOString(),
          text: line,
          emotion: r.emotion,
          uncertain: r.uncertain
        });
        return {
          index: i + 1,
          text: line,
          status: "ok",
          emotion: r.emotion,
          share: r.scores[0].share,
          uncertain: r.uncertain
        };
      }
      return {
        index: i + 1,
        text: line,
        status: r.status,
        error: r.message || "Could not classify"
      };
    });

    if (batchSave.checked && okEntries.length) {
      appendHistoryEntries(okEntries.reverse());
    }

    // Summary card
    var totalOk = okEntries.length;
    var pillsHtml = Object.keys(EMO).map(function (k) {
      var c = counts[k] || 0;
      if (!c) return "";
      return '<span class="pill emo-' + k + '"><span aria-hidden="true">' + EMO[k].ico + '</span>' + EMO[k].label + ": " + c + '</span>';
    }).join("");

    var barsHtml = '<div class="bars">' + Object.keys(EMO).map(function (k) {
      var c = counts[k] || 0;
      var share = totalOk ? c / totalOk : 0;
      return '<div class="bar bar-wide">' +
        '<span class="bar-label"><span aria-hidden="true">' + EMO[k].ico + '</span>' + EMO[k].label + '</span>' +
        '<div class="track"><div class="fill emo-' + k + '" style="width:' + (share * 100).toFixed(1) + '%"></div></div>' +
        '<span class="pct">' + c + ' &middot; ' + pct(share) + '</span></div>';
    }).join("") + '</div>';

    batchSummary.innerHTML =
      '<div class="card-title-row" style="margin-bottom:6px"><h3>Batch summary</h3>' +
      '<span class="badge badge-ok">' + totalOk + ' / ' + lines.length + ' classified</span></div>' +
      '<p class="small">Emotion breakdown across the submitted messages.</p>' +
      (pillsHtml ? '<div class="batch-pills">' + pillsHtml + '</div>' : "") +
      '<div style="margin-top:14px">' + barsHtml + '</div>';

    // Results table
    batchTbody.innerHTML = lastBatchRows.map(function (row) {
      if (row.status !== "ok") {
        return '<tr>' +
          '<td class="num" style="text-align:left">' + row.index + '</td>' +
          '<td class="msg-col">' + esc(row.text) + '</td>' +
          '<td colspan="3" class="small">' + esc(row.error) + '</td>' +
          '</tr>';
      }
      var m = EMO[row.emotion];
      var confBadge = row.uncertain
        ? '<span class="badge badge-warn">Uncertain</span>'
        : '<span class="badge badge-ok">Confident</span>';
      return '<tr>' +
        '<td class="num" style="text-align:left">' + row.index + '</td>' +
        '<td class="msg-col">' + esc(row.text) + '</td>' +
        '<td><span class="pill emo-' + row.emotion + '"><span aria-hidden="true">' + m.ico + '</span>' + m.label + '</span></td>' +
        '<td class="num">' + pct(row.share) + '</td>' +
        '<td>' + confBadge + '</td>' +
        '</tr>';
    }).join("");

    batchResultsCard.hidden = false;
    showToast("Analyzed " + lines.length + (lines.length === 1 ? " message." : " messages."), "success");
  }

  function exportBatchCsv() {
    if (!lastBatchRows.length) return;
    var rows = [["#", "Message", "Emotion", "TopShare", "Confidence"]];
    lastBatchRows.forEach(function (row) {
      rows.push([
        row.index,
        row.text,
        row.status === "ok" ? EMO[row.emotion].label : "N/A",
        row.status === "ok" ? pct(row.share) : "",
        row.status === "ok" ? (row.uncertain ? "Uncertain" : "Confident") : (row.error || "Skipped")
      ]);
    });
    var csv = rows.map(function (r) { return r.map(csvCell).join(","); }).join("\r\n");
    downloadFile("textvibe-batch-results.csv", csv, "text/csv;charset=utf-8");
    showToast("Batch results exported as CSV.", "success");
  }

  tabSingle.addEventListener("click", function () { switchMode("single"); });
  tabBatch.addEventListener("click", function () { switchMode("batch"); });

  document.querySelectorAll("[data-open-mode]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var mode = btn.getAttribute("data-open-mode");
      if (mode !== "single" && mode !== "compare" && mode !== "batch") return;
      switchMode(mode);
      $("analyzer").scrollIntoView({ behavior: "smooth" });
      window.setTimeout(function () {
        var focusTarget = mode === "compare" ? cmpA : mode === "batch" ? batchInput : input;
        if (focusTarget) focusTarget.focus({ preventScroll: true });
      }, 320);
    });
  });
  batchInput.addEventListener("input", updateBatchCounter);
  $("batch-sample").addEventListener("click", function () {
    batchInput.value = SAMPLE_BATCH;
    updateBatchCounter();
    runBatch();
  });
  $("batch-clear").addEventListener("click", function () {
    batchInput.value = "";
    lastBatchRows = [];
    updateBatchCounter();
    batchResultsCard.hidden = true;
    batchSummary.innerHTML =
      '<div class="result-empty"><p><strong>Batch summary</strong></p>' +
      '<p class="small">Run a batch of up to 50 messages to compare emotions side by side and export results as CSV.</p></div>';
    batchInput.focus();
  });
  $("batch-analyze").addEventListener("click", runBatch);
  $("batch-export").addEventListener("click", exportBatchCsv);

  /* -----------------------------------------
     Per-user History (search, filter, delete, export)
     ----------------------------------------- */
  function renderHistory() {
    var list = $("hist-list");
    var stats = $("hist-stats");
    var clearBtn = $("clear-history");
    var csvBtn = $("export-csv");
    var jsonBtn = $("export-json");

    if (!currentSession) {
      list.innerHTML = '<p class="empty-state">No analyses yet.</p>';
      stats.innerHTML = '<p class="empty-state">No data yet.</p>';
      histFooter.hidden = true;
      histInsights.hidden = true;
      histTimelineWrap.hidden = true;
      clearBtn.disabled = true;
      csvBtn.disabled = true;
      jsonBtn.disabled = true;
      return;
    }

    var all = loadHist();
    clearBtn.disabled = all.length === 0;
    csvBtn.disabled = all.length === 0;
    jsonBtn.disabled = all.length === 0;

    // Distribution always reflects the account's full saved history
    if (!all.length) {
      list.innerHTML = '<p class="empty-state">No analyses yet for this account.</p>';
      stats.innerHTML = '<p class="empty-state">No data yet.</p>';
      histFooter.hidden = true;
      histInsights.hidden = true;
      histTimelineWrap.hidden = true;
      histHeading.textContent = "Last 10 messages";
      return;
    }

    var query = (histSearch.value || "").trim().toLowerCase();
    var emoFilter = histFilter.value || "";

    // Keep original index so individual delete removes the right entry
    var indexed = all.map(function (item, idx) { return { item: item, idx: idx }; });
    var filtered = indexed.filter(function (entry) {
      if (emoFilter && entry.item.emotion !== emoFilter) return false;
      if (query && String(entry.item.text || "").toLowerCase().indexOf(query) === -1) return false;
      return true;
    });

    var isFiltered = Boolean(query || emoFilter);
    histHeading.textContent = showAllHistory
      ? "All messages (" + filtered.length + ")"
      : (isFiltered ? "Filtered (" + filtered.length + ")" : "Last 10 messages");

    if (!filtered.length) {
      list.innerHTML =
        '<div class="empty-state"><p>No matching analyses.</p>' +
        '<button class="link-btn" id="reset-hist-filters" type="button" style="margin-top:6px">Reset filters</button></div>';
      var resetBtn = $("reset-hist-filters");
      if (resetBtn) {
        resetBtn.addEventListener("click", function () {
          histSearch.value = "";
          histFilter.value = "";
          renderHistory();
        });
      }
      histFooter.hidden = true;
    } else {
      var visible = showAllHistory ? filtered : filtered.slice(0, HIST_DISPLAY);
      list.innerHTML = visible.map(function (entry) {
        var x = entry.item;
        var m = EMO[x.emotion] || EMO.sadness;
        var cls = EMO[x.emotion] ? "emo-" + x.emotion : "";
        var uncertainLabel = x.uncertain ? " (uncertain)" : "";
        var when = formatRelativeTime(x.t);
        return '<div class="hist-item">' +
          '<button class="hist-msg-btn" type="button" data-hist-load="' + entry.idx + '" title="Load message into analyzer">' +
          '<span class="t">' + esc(x.text) + '</span>' +
          (when ? '<span class="hist-time">' + esc(when) + '</span>' : "") +
          '</button>' +
          '<span class="pill ' + cls + '" title="' + m.label + uncertainLabel + '">' +
          '<span aria-hidden="true">' + m.ico + '</span>' + m.label + (x.uncertain ? " ?" : "") +
          '</span>' +
          '<button class="btn-icon hist-del" type="button" data-hist-del="' + entry.idx + '" aria-label="Delete this analysis">&times;</button>' +
          '</div>';
      }).join("");

      list.querySelectorAll("[data-hist-load]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var item = all[Number(btn.getAttribute("data-hist-load"))];
          if (!item) return;
          switchMode("single");
          input.value = item.text;
          $("counter").textContent = input.value.length + " / 2000";
          analyze({ save: false });
          $("analyzer").scrollIntoView({ behavior: "smooth" });
        });
      });

      list.querySelectorAll("[data-hist-del]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var idx = Number(btn.getAttribute("data-hist-del"));
          var next = loadHist();
          if (idx >= 0 && idx < next.length) {
            var targetItem = next[idx];
            if (auth.isServerMode && auth.isServerMode() && targetItem && targetItem.id) {
              auth.deleteHistoryEntry(targetItem.id).then(function (ok) {
                if (!ok) {
                  showToast("Could not delete analysis.", "error");
                  return;
                }
                histCache = histCache.filter(function (item) { return item.id !== targetItem.id; });
                renderHistory();
                showToast("Analysis removed.", "info");
              });
              return;
            }
            next.splice(idx, 1);
            saveHist(next);
            renderHistory();
            showToast("Analysis removed.", "info");
          }
        });
      });

      if (filtered.length > HIST_DISPLAY) {
        histFooter.hidden = false;
        histCountNote.textContent = "Showing " + visible.length + " of " + filtered.length + " saved.";
        histToggleAll.textContent = showAllHistory ? "Show 10" : "Show all (" + filtered.length + ")";
      } else {
        histFooter.hidden = true;
      }
    }

    var counts = {};
    all.forEach(function (x) { counts[x.emotion] = (counts[x.emotion] || 0) + 1; });

    stats.innerHTML = '<div class="bars">' + Object.keys(EMO).map(function (k) {
      var c = counts[k] || 0;
      var share = c / all.length;
      return '<div class="bar bar-wide">' +
        '<span class="bar-label"><span aria-hidden="true">' + EMO[k].ico + '</span>' + EMO[k].label + '</span>' +
        '<div class="track"><div class="fill emo-' + k + '" style="width:' + (share * 100).toFixed(1) + '%"></div></div>' +
        '<span class="pct">' + c + ' &middot; ' + pct(share) + '</span></div>';
    }).join("") + '</div>' +
      '<p class="small" style="margin-top:12px">Based on ' + all.length + ' saved ' + (all.length === 1 ? "analysis" : "analyses") + ' for @' + esc(currentSession.username) + '.</p>';

    // Personal insights KPI strip
    var topKey = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];
    var confidentCount = all.filter(function (x) { return !x.uncertain; }).length;
    var daySet = {};
    all.forEach(function (x) { if (x.t) daySet[String(x.t).slice(0, 10)] = true; });
    $("ins-top").textContent = topKey && EMO[topKey] ? EMO[topKey].ico + " " + EMO[topKey].label : "\u2014";
    $("ins-conf").textContent = Math.round((confidentCount / all.length) * 100) + "%";
    $("ins-days").textContent = String(Object.keys(daySet).length);
    $("ins-cap").textContent = all.length + " / " + HIST_CAP;
    histInsights.hidden = false;

    renderTimeline(all);
  }

  /* -----------------------------------------
     Inline SVG Emotion Trend Timeline (zero deps)
     ----------------------------------------- */
  function renderTimeline(all) {
    if (all.length < 2) {
      histTimelineWrap.hidden = true;
      return;
    }
    var laneKeys = ["joy", "love", "surprise", "sadness", "fear", "anger"];
    var laneIndex = {};
    laneKeys.forEach(function (k, i) { laneIndex[k] = i; });

    // Chronological slice (oldest -> newest, up to 16 entries)
    var pts = all.slice(0, 16).reverse();
    var W = 480, H = 148, padL = 62, padR = 14, padT = 14, padB = 14;
    var plotW = W - padL - padR;
    var plotH = H - padT - padB;
    var stepX = pts.length > 1 ? plotW / (pts.length - 1) : 0;
    var stepY = plotH / (laneKeys.length - 1);

    var guides = laneKeys.map(function (k, i) {
      var y = (padT + i * stepY).toFixed(1);
      return '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="var(--line)" stroke-width="1" stroke-dasharray="2 3" />' +
        '<text class="timeline-axis-lbl" x="' + (padL - 8) + '" y="' + (Number(y) + 3.5).toFixed(1) + '" text-anchor="end">' + EMO[k].label + '</text>';
    }).join("");

    var coords = pts.map(function (x, i) {
      var li = Object.prototype.hasOwnProperty.call(laneIndex, x.emotion) ? laneIndex[x.emotion] : 3;
      return {
        x: (padL + i * stepX).toFixed(1),
        y: (padT + li * stepY).toFixed(1),
        item: x
      };
    });

    var poly = coords.map(function (c) { return c.x + "," + c.y; }).join(" ");
    var dots = coords.map(function (c) {
      var m = EMO[c.item.emotion] || EMO.sadness;
      var colorVar = "var(--emo-" + (EMO[c.item.emotion] ? c.item.emotion : "sadness") + ")";
      var snip = String(c.item.text || "").slice(0, 60);
      return '<circle cx="' + c.x + '" cy="' + c.y + '" r="4.8" fill="' + colorVar + '" stroke="var(--surface)" stroke-width="1.6">' +
        '<title>' + esc(m.label + ": " + snip) + '</title></circle>';
    }).join("");

    histTimeline.innerHTML =
      '<svg class="timeline-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Emotion timeline of recent analyses">' +
      guides +
      '<polyline fill="none" stroke="var(--line-strong)" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" points="' + poly + '" />' +
      dots +
      '</svg>';
    histTimelineWrap.hidden = false;
  }

  function exportHistoryCsv() {
    var h = loadHist();
    if (!h.length) return;
    var rows = [["Timestamp", "Message", "Emotion", "Confidence"]];
    h.forEach(function (x) {
      rows.push([
        x.t || "",
        x.text || "",
        EMO[x.emotion] ? EMO[x.emotion].label : x.emotion,
        x.uncertain ? "Uncertain" : "Confident"
      ]);
    });
    var csv = rows.map(function (r) { return r.map(csvCell).join(","); }).join("\r\n");
    downloadFile("textvibe-history-" + currentSession.username.toLowerCase() + ".csv", csv, "text/csv;charset=utf-8");
    showToast("History exported as CSV.", "success");
  }

  function exportHistoryJson() {
    var h = loadHist();
    if (!h.length) return;
    var payload = JSON.stringify({
      app: "TextVibe",
      username: currentSession.username,
      exportedAt: new Date().toISOString(),
      analyses: h
    }, null, 2);
    downloadFile("textvibe-history-" + currentSession.username.toLowerCase() + ".json", payload, "application/json;charset=utf-8");
    showToast("History exported as JSON.", "success");
  }

  histSearch.addEventListener("input", renderHistory);
  histFilter.addEventListener("change", renderHistory);
  histToggleAll.addEventListener("click", function () {
    showAllHistory = !showAllHistory;
    renderHistory();
  });
  $("export-csv").addEventListener("click", exportHistoryCsv);
  $("export-json").addEventListener("click", exportHistoryJson);

  /* -----------------------------------------
     Metrics
     ----------------------------------------- */
  function fillMetrics() {
    if (!metrics.test_accuracy) return;
    $("m-acc").textContent = (metrics.test_accuracy * 100).toFixed(2) + "%";
    $("m-f1").textContent = metrics.test_macro_f1.toFixed(4);
    $("m-conf").textContent = pct(metrics.test_coverage_confident);
    $("m-conf-acc").textContent = pct(metrics.test_accuracy_on_confident);
    $("stat-f1").textContent = metrics.test_macro_f1.toFixed(2);
    $("d-model").textContent = "Linear SVM";
    $("d-feat").textContent = metrics.features.toLocaleString();
    $("d-train").textContent = metrics.train_rows.toLocaleString();
    $("d-val").textContent = metrics.val_rows.toLocaleString();
    $("d-test").textContent = metrics.test_rows.toLocaleString();
    $("d-margin").textContent = metrics.uncertain_margin;
  }

  /* -----------------------------------------
     Navigation menu (mobile collapse)
     ----------------------------------------- */
  function setNavOpen(open) {
    navMenu.classList.toggle("open", open);
    navToggle.setAttribute("aria-expanded", open ? "true" : "false");
    var menuIco = navToggle.querySelector(".ico-menu");
    var closeIco = navToggle.querySelector(".ico-close");
    if (menuIco) menuIco.hidden = open;
    if (closeIco) closeIco.hidden = !open;
  }

  navToggle.addEventListener("click", function () {
    setNavOpen(!navMenu.classList.contains("open"));
  });

  navMenu.querySelectorAll("a").forEach(function (link) {
    link.addEventListener("click", function () { setNavOpen(false); });
  });

  document.addEventListener("click", function (e) {
    if (navMenu.classList.contains("open") &&
        !navMenu.contains(e.target) &&
        !navToggle.contains(e.target)) {
      setNavOpen(false);
    }
  });

  /* -----------------------------------------
     Modals: Clear history & Account profile
     ----------------------------------------- */
  function openConfirmModal() {
    if (!currentSession || loadHist().length === 0) return;
    lastFocusedBeforeModal = document.activeElement;
    confirmModal.hidden = false;
    $("confirm-cancel").focus();
  }

  function closeConfirmModal() {
    confirmModal.hidden = true;
    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === "function") {
      lastFocusedBeforeModal.focus();
    }
    lastFocusedBeforeModal = null;
  }

  $("clear-history").addEventListener("click", openConfirmModal);
  $("confirm-cancel").addEventListener("click", closeConfirmModal);
  confirmModal.addEventListener("click", function (e) {
    if (e.target === confirmModal) closeConfirmModal();
  });
  $("confirm-ok").addEventListener("click", function () {
    if (auth.isServerMode && auth.isServerMode()) {
      auth.clearHistoryAll().then(function (ok) {
        if (!ok) {
          showToast("Could not clear database journal.", "error");
          return;
        }
        histCache = [];
        showAllHistory = false;
        renderHistory();
        closeConfirmModal();
        showToast("Analysis history cleared.", "info");
      });
      return;
    }
    saveHist([]);
    showAllHistory = false;
    renderHistory();
    closeConfirmModal();
    showToast("Analysis history cleared.", "info");
  });

  function openProfileModal() {
    if (!currentSession) return;
    var prof = auth.getUserProfile ? auth.getUserProfile(currentSession.username) : null;
    var name = prof ? prof.name : currentSession.name;
    var email = prof ? prof.email : currentSession.email;
    var created = prof && prof.createdAt ? prof.createdAt : null;

    $("profile-avatar").textContent = getInitials(name, currentSession.username);
    $("profile-name").textContent = name;
    $("profile-handle").textContent = "@" + currentSession.username;
    $("profile-email").textContent = email || "\u2014";
    $("profile-since").textContent = created ? formatRelativeTime(created) : "\u2014";
    $("profile-session").textContent = (auth.isServerMode && auth.isServerMode() ? "Neon DB \u00B7 " : "") + (currentSession.storage === "local" ? "Persistent" : "This tab only");
    $("profile-count").textContent = String(loadHist().length);
    var adminBtn = $("profile-admin-btn");
    if (adminBtn) adminBtn.hidden = !Boolean(currentSession.isAdmin && auth.isServerMode && auth.isServerMode());
    $("profile-edit-name").value = name;
    $("profile-edit-name").setAttribute("aria-invalid", "false");
    $("profile-name-err").hidden = true;
    $("profile-name-err").textContent = "";

    lastFocusedBeforeModal = document.activeElement;
    setNavOpen(false);
    profileModal.hidden = false;
    $("profile-edit-name").focus();
  }

  function closeProfileModal() {
    profileModal.hidden = true;
    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === "function") {
      lastFocusedBeforeModal.focus();
    }
    lastFocusedBeforeModal = null;
  }

  $("nav-user-pill").addEventListener("click", openProfileModal);
  $("profile-close").addEventListener("click", closeProfileModal);
  $("profile-cancel").addEventListener("click", closeProfileModal);
  profileModal.addEventListener("click", function (e) {
    if (e.target === profileModal) closeProfileModal();
  });

  $("profile-form").addEventListener("submit", async function (e) {
    e.preventDefault();
    if (!currentSession || !auth.updateDisplayName) return;
    var val = $("profile-edit-name").value;
    var res = await auth.updateDisplayName(currentSession.username, val);
    var errEl = $("profile-name-err");
    if (!res.ok) {
      $("profile-edit-name").setAttribute("aria-invalid", "true");
      errEl.textContent = res.error;
      errEl.hidden = false;
      return;
    }
    currentSession.name = res.name;
    $("nav-user-name").textContent = res.name;
    $("nav-avatar").textContent = getInitials(res.name, currentSession.username);
    $("nav-user-pill").setAttribute("title", res.name + " (@" + currentSession.username + ") — click for profile");
    $("profile-name").textContent = res.name;
    $("profile-avatar").textContent = getInitials(res.name, currentSession.username);
    $("profile-edit-name").setAttribute("aria-invalid", "false");
    errEl.hidden = true;
    showToast("Display name updated.", "success");
    closeProfileModal();
  });

  $("profile-export").addEventListener("click", function () {
    if (!currentSession) return;
    var prof = auth.getUserProfile ? auth.getUserProfile(currentSession.username) : {
      name: currentSession.name,
      email: currentSession.email,
      username: currentSession.username
    };
    var payload = JSON.stringify({
      app: "TextVibe",
      exportedAt: new Date().toISOString(),
      profile: prof,
      analyses: loadHist()
    }, null, 2);
    downloadFile("textvibe-account-" + currentSession.username.toLowerCase() + ".json", payload, "application/json;charset=utf-8");
    showToast("Account data exported.", "success");
  });

  function openShortcutsModal() {
    lastFocusedBeforeModal = document.activeElement;
    shortcutsModal.hidden = false;
    $("shortcuts-ok").focus();
  }

  function closeShortcutsModal() {
    shortcutsModal.hidden = true;
    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === "function") {
      lastFocusedBeforeModal.focus();
    }
    lastFocusedBeforeModal = null;
  }

  $("shortcuts-btn").addEventListener("click", openShortcutsModal);
  $("shortcuts-close").addEventListener("click", closeShortcutsModal);
  $("shortcuts-ok").addEventListener("click", closeShortcutsModal);
  shortcutsModal.addEventListener("click", function (e) {
    if (e.target === shortcutsModal) closeShortcutsModal();
  });

  async function loadAdminDirectory() {
    var body = $("admin-modal-body");
    if (!body) return;
    body.innerHTML = '<p class="small">Loading users from Neon PostgreSQL...</p>';
    var res = await auth.fetchAdminUsers();
    if (!res || !res.ok) {
      body.innerHTML = '<div class="notice err" role="alert">' + esc((res && res.error) || "Could not load user directory.") + '</div>';
      return;
    }
    var userRows = (res.users || []).map(function (u) {
      return '<tr>' +
        '<td><strong>' + esc(u.name) + '</strong><br><span class="small">@' + esc(u.username) + '</span></td>' +
        '<td>' + esc(u.email) + '</td>' +
        '<td>' + esc(formatRelativeTime(u.created_at)) + '</td>' +
        '<td>' + esc(u.last_login_at ? formatRelativeTime(u.last_login_at) : "\u2014") + '</td>' +
        '<td class="num">' + esc(u.login_count) + '</td>' +
        '<td class="num">' + esc(u.analysis_count) + '</td>' +
        '</tr>';
    }).join("");
    var loginRows = (res.recentLogins || []).slice(0, 15).map(function (l) {
      return '<tr>' +
        '<td>@' + esc(l.username) + '</td>' +
        '<td>' + esc(l.email) + '</td>' +
        '<td>' + esc(formatRelativeTime(l.logged_in_at)) + '</td>' +
        '</tr>';
    }).join("");

    body.innerHTML =
      '<div class="small" style="margin-bottom:10px"><strong>' + esc(res.totalUsers) + '</strong> registered account' + (res.totalUsers === 1 ? "" : "s") + ' in Neon PostgreSQL</div>' +
      '<div class="table-wrap" style="max-height:240px;overflow:auto;border:1px solid var(--line);border-radius:var(--radius-md);padding:0 8px">' +
      '<table><thead><tr><th>User</th><th>Email</th><th>Joined</th><th>Last login</th><th style="text-align:right">Logins</th><th style="text-align:right">Analyses</th></tr></thead>' +
      '<tbody>' + (userRows || '<tr><td colspan="6" class="small">No users yet.</td></tr>') + '</tbody></table></div>' +
      '<h3 style="font-size:14px;margin:16px 0 6px">Recent logins</h3>' +
      '<div class="table-wrap" style="max-height:170px;overflow:auto;border:1px solid var(--line);border-radius:var(--radius-md);padding:0 8px">' +
      '<table><thead><tr><th>User</th><th>Email</th><th>Time</th></tr></thead>' +
      '<tbody>' + (loginRows || '<tr><td colspan="3" class="small">No login events yet.</td></tr>') + '</tbody></table></div>';
  }

  function openAdminModal() {
    if (!adminModal) return;
    if (!profileModal.hidden) profileModal.hidden = true;
    lastFocusedBeforeModal = document.activeElement;
    adminModal.hidden = false;
    loadAdminDirectory();
  }

  function closeAdminModal() {
    if (!adminModal) return;
    adminModal.hidden = true;
    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === "function") {
      lastFocusedBeforeModal.focus();
    }
    lastFocusedBeforeModal = null;
  }

  if ($("profile-admin-btn")) $("profile-admin-btn").addEventListener("click", openAdminModal);
  if ($("admin-close")) $("admin-close").addEventListener("click", closeAdminModal);
  if ($("admin-ok")) $("admin-ok").addEventListener("click", closeAdminModal);
  if ($("admin-refresh")) $("admin-refresh").addEventListener("click", loadAdminDirectory);
  if (adminModal) {
    adminModal.addEventListener("click", function (e) {
      if (e.target === adminModal) closeAdminModal();
    });
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      if (adminModal && !adminModal.hidden) {
        closeAdminModal();
      } else if (!shortcutsModal.hidden) {
        closeShortcutsModal();
      } else if (!profileModal.hidden) {
        closeProfileModal();
      } else if (!confirmModal.hidden) {
        closeConfirmModal();
      } else if (navMenu.classList.contains("open")) {
        setNavOpen(false);
        navToggle.focus();
      }
    } else if (e.key === "?" && !appShell.hidden) {
      var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
      if (tag !== "input" && tag !== "textarea" && tag !== "select" && shortcutsModal.hidden) {
        e.preventDefault();
        openShortcutsModal();
      }
    }
  });

  /* -----------------------------------------
     Auth UI helpers
     ----------------------------------------- */
  function showAlert(el, msg) {
    if (!msg) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.textContent = msg;
    el.hidden = false;
  }

  function setFieldError(fieldObj, message, showMessage) {
    var shouldShow = Boolean(showMessage && message);
    fieldObj.input.setAttribute("aria-invalid", shouldShow ? "true" : "false");
    fieldObj.err.hidden = !shouldShow;
    fieldObj.err.textContent = shouldShow ? message : "";
  }

  function updateStrengthUI(password) {
    var wrap = $("pw-strength");
    var label = $("pw-strength-label");
    var result = auth.scorePassword(password);
    wrap.setAttribute("data-level", String(result.level));
    label.textContent = result.label || "Enter a password";
    $("req-len").classList.toggle("met", result.reqs.length);
    $("req-letter").classList.toggle("met", result.reqs.letter);
    $("req-num").classList.toggle("met", result.reqs.number);
  }

  function validateRegisterForm(forceShowAll) {
    var vals = {
      name: regFields.name.input.value,
      email: regFields.email.input.value,
      username: regFields.username.input.value,
      password: regFields.password.input.value,
      confirmPassword: regFields.confirmPassword.input.value
    };
    var errors = {
      name: auth.validateName(vals.name),
      email: auth.validateEmail(vals.email, true),
      username: auth.validateUsername(vals.username, true),
      password: auth.validatePassword(vals.password),
      confirmPassword: auth.validateConfirmPassword(vals.password, vals.confirmPassword)
    };

    Object.keys(regFields).forEach(function (key) {
      setFieldError(regFields[key], errors[key], forceShowAll || regTouched[key]);
    });

    updateStrengthUI(vals.password);

    var isValid = !errors.name && !errors.email && !errors.username && !errors.password && !errors.confirmPassword;
    regSubmit.disabled = !isValid;
    return isValid;
  }

  function resetPasswordToggles() {
    document.querySelectorAll("[data-toggle-pw]").forEach(function (btn) {
      var target = $(btn.getAttribute("data-toggle-pw"));
      if (target) target.type = "password";
      btn.setAttribute("aria-pressed", "false");
      var baseLabel = target && target.id === "reg-confirm" ? "confirm password" : "password";
      btn.setAttribute("aria-label", "Show " + baseLabel);
      var eye = btn.querySelector(".ico-eye");
      var eyeOff = btn.querySelector(".ico-eye-off");
      if (eye) eye.hidden = false;
      if (eyeOff) eyeOff.hidden = true;
    });
  }

  function resetRegisterForm() {
    regForm.reset();
    resetPasswordToggles();
    Object.keys(regTouched).forEach(function (k) {
      regTouched[k] = false;
      setFieldError(regFields[k], "", false);
    });
    updateStrengthUI("");
    regSubmit.disabled = true;
    showAlert(regError, "");
  }

  function resetLoginForm() {
    loginForm.reset();
    resetPasswordToggles();
    showAlert(loginError, "");
  }

  function showAuthView(which) {
    var showReg = which === "register";
    loginView.hidden = showReg;
    registerView.hidden = !showReg;
    showAlert(loginError, "");
    showAlert(regError, "");
    if (showReg) {
      validateRegisterForm(false);
      regFields.name.input.focus();
    } else {
      loginId.focus();
    }
  }

  function showLanding() {
    appShell.hidden = true;
    authScreen.hidden = true;
    if (landingScreen) landingScreen.hidden = false;
    window.scrollTo(0, 0);
  }

  function openAuthFromLanding(which) {
    if (landingScreen) landingScreen.hidden = true;
    appShell.hidden = true;
    authScreen.hidden = false;
    showAuthView(which || "login");
    window.scrollTo(0, 0);
  }

  function enterApp(session) {
    currentSession = session;
    showAllHistory = false;
    $("nav-user-name").textContent = session.name;
    $("nav-user-pill").setAttribute("title", session.name + " (@" + session.username + ") \u2014 click for profile");
    $("nav-avatar").textContent = getInitials(session.name, session.username);

    if (landingScreen) landingScreen.hidden = true;
    authScreen.hidden = true;
    appShell.hidden = false;
    setNavOpen(false);
    switchMode("single");
    input.value = "";
    $("counter").textContent = "0 / 2000";
    liveToggle.checked = false;
    batchInput.value = "";
    lastBatchRows = [];
    updateBatchCounter();
    batchResultsCard.hidden = true;
    cmpA.value = "";
    cmpB.value = "";
    updateCmpCounters();
    cmpResults.hidden = true;
    cmpResults.innerHTML = "";
    histSearch.value = "";
    histFilter.value = "";
    resetResultPanel();
    refreshHistoryFromServer();
    window.scrollTo(0, 0);
  }

  function exitToAuth(message) {
    currentSession = null;
    histCache = [];
    showAllHistory = false;
    lastBatchRows = [];
    setNavOpen(false);
    if (!confirmModal.hidden) closeConfirmModal();
    if (!profileModal.hidden) closeProfileModal();
    if (adminModal && !adminModal.hidden) closeAdminModal();
    if (!shortcutsModal.hidden) closeShortcutsModal();
    input.value = "";
    $("counter").textContent = "0 / 2000";
    liveToggle.checked = false;
    cmpA.value = "";
    cmpB.value = "";
    updateCmpCounters();
    cmpResults.hidden = true;
    cmpResults.innerHTML = "";
    histSearch.value = "";
    histFilter.value = "";
    resetResultPanel();
    renderHistory();

    appShell.hidden = true;
    if (landingScreen) landingScreen.hidden = true;
    authScreen.hidden = false;
    resetRegisterForm();
    resetLoginForm();
    showAuthView("login");
    if (message) showToast(message, "info");
  }

  document.querySelectorAll("[data-toggle-pw]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var target = $(btn.getAttribute("data-toggle-pw"));
      if (!target) return;
      var showing = target.type === "text";
      target.type = showing ? "password" : "text";
      btn.setAttribute("aria-pressed", showing ? "false" : "true");
      var baseLabel = target.id === "reg-confirm" ? "confirm password" : "password";
      btn.setAttribute("aria-label", (showing ? "Show " : "Hide ") + baseLabel);
      var eye = btn.querySelector(".ico-eye");
      var eyeOff = btn.querySelector(".ico-eye-off");
      if (eye) eye.hidden = !showing;
      if (eyeOff) eyeOff.hidden = showing;
    });
  });

  $("go-register").addEventListener("click", function () { showAuthView("register"); });
  $("go-login").addEventListener("click", function () { showAuthView("login"); });
  if ($("back-to-landing")) {
    $("back-to-landing").addEventListener("click", showLanding);
  }
  document.querySelectorAll("[data-open-auth]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      openAuthFromLanding(btn.getAttribute("data-open-auth"));
    });
  });

  Object.keys(regFields).forEach(function (key) {
    var field = regFields[key].input;
    field.addEventListener("input", function () {
      regTouched[key] = true;
      showAlert(regError, "");
      validateRegisterForm(false);
    });
    field.addEventListener("blur", function () {
      if (field.value.length > 0 || regTouched[key]) {
        regTouched[key] = true;
        validateRegisterForm(false);
      }
    });
  });

  regForm.addEventListener("submit", async function (e) {
    e.preventDefault();
    showAlert(regError, "");
    if (!validateRegisterForm(true)) return;
    if (!auth.hasWebCrypto()) {
      showAlert(regError, "Secure password hashing is unavailable in this browser context. Open the site over https://, http://localhost, or a modern Chromium browser.");
      return;
    }

    regSubmit.disabled = true;
    regSubmit.textContent = "Creating account...";
    try {
      var res = await auth.registerUser({
        name: regFields.name.input.value,
        email: regFields.email.input.value,
        username: regFields.username.input.value,
        password: regFields.password.input.value,
        confirmPassword: regFields.confirmPassword.input.value
      });
      if (!res.ok) {
        if (res.errors) {
          Object.keys(regFields).forEach(function (k) {
            if (res.errors[k]) {
              regTouched[k] = true;
              setFieldError(regFields[k], res.errors[k], true);
            }
          });
        } else {
          showAlert(regError, res.error || "Could not create account. Please try again.");
        }
        validateRegisterForm(true);
        return;
      }
      resetRegisterForm();
      enterApp(res.session);
      showToast("Account created. Welcome, " + res.session.name + "!", "success");
    } catch (err) {
      showAlert(regError, err && err.message ? err.message : "Could not create account. Please try again.");
      validateRegisterForm(true);
    } finally {
      regSubmit.textContent = "Create account";
    }
  });

  loginForm.addEventListener("submit", async function (e) {
    e.preventDefault();
    showAlert(loginError, "");
    var id = loginId.value.trim();
    var pw = loginPw.value;
    if (!id || !pw) {
      showAlert(loginError, auth.GENERIC_LOGIN_ERROR);
      return;
    }
    if (!auth.hasWebCrypto()) {
      showAlert(loginError, "Secure password verification is unavailable in this browser context. Open the site over https://, http://localhost, or a modern Chromium browser.");
      return;
    }

    loginSubmit.disabled = true;
    loginSubmit.textContent = "Signing in...";
    try {
      var res = await auth.loginUser(id, pw, loginStay.checked);
      if (!res.ok) {
        showAlert(loginError, res.error || auth.GENERIC_LOGIN_ERROR);
        loginPw.value = "";
        loginPw.focus();
        return;
      }
      resetLoginForm();
      enterApp(res.session);
      showToast("Signed in as " + res.session.name + ".", "success");
    } catch (err) {
      showAlert(loginError, err && err.message ? err.message : "Could not sign in. Please try again.");
    } finally {
      loginSubmit.disabled = false;
      loginSubmit.textContent = "Sign in";
    }
  });

  $("logout-btn").addEventListener("click", async function () {
    await auth.clearSession();
    exitToAuth("You have been logged out.");
  });

  window.addEventListener("storage", function (e) {
    if (e.key === auth.SESSION_KEY || e.key === auth.USERS_KEY) {
      var active = auth.getActiveSession();
      if (!active && currentSession) {
        exitToAuth("Your session has ended.");
      } else if (active && !currentSession) {
        enterApp(active);
      }
    } else if (e.key === THEME_KEY) {
      applyTheme(getThemeMode(), false);
    }
  });

  /* -----------------------------------------
     Single analyzer event listeners
     ----------------------------------------- */
  input.addEventListener("input", function () {
    $("counter").textContent = input.value.length + " / 2000";
    if (liveToggle.checked) {
      window.clearTimeout(liveTimer);
      liveTimer = window.setTimeout(function () { analyze({ save: false }); }, 250);
    }
  });

  liveToggle.addEventListener("change", function () {
    if (liveToggle.checked && input.value.trim()) {
      analyze({ save: false });
    }
  });

  input.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") analyze({ save: true });
  });

  $("analyze").addEventListener("click", function () { analyze({ save: true }); });

  $("clear").addEventListener("click", function () {
    window.clearTimeout(liveTimer);
    input.value = "";
    $("counter").textContent = "0 / 2000";
    resetResultPanel();
    input.focus();
  });

  document.querySelectorAll(".ex").forEach(function (b) {
    b.addEventListener("click", function () {
      switchMode("single");
      input.value = b.textContent;
      $("counter").textContent = input.value.length + " / 2000";
      analyze({ save: true });
      $("analyzer").scrollIntoView({ behavior: "smooth" });
    });
  });

  document.querySelectorAll(".chip-emo").forEach(function (b) {
    b.addEventListener("click", function () {
      var sample = EXAMPLES_BY_EMO[b.dataset.emo];
      if (!sample) return;
      switchMode("single");
      input.value = sample;
      $("counter").textContent = input.value.length + " / 2000";
      analyze({ save: true });
      $("analyzer").scrollIntoView({ behavior: "smooth" });
    });
  });

  /* -----------------------------------------
     Active nav link highlight on scroll
     ----------------------------------------- */
  if ("IntersectionObserver" in window) {
    var navLinks = Array.prototype.slice.call(document.querySelectorAll(".nav-links a"));
    var sectionIds = ["analyzer", "how", "emotions", "performance", "history"];
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        navLinks.forEach(function (a) {
          a.classList.toggle("active", a.getAttribute("href") === "#" + entry.target.id);
        });
      });
    }, { rootMargin: "-25% 0px -65% 0px", threshold: 0 });
    sectionIds.forEach(function (id) {
      var el = $(id);
      if (el) observer.observe(el);
    });
  }

  /* -----------------------------------------
     Initialize app (auto-detects Neon PostgreSQL backend)
     ----------------------------------------- */
  (async function startApp() {
    applyTheme(getThemeMode(), false);
    fillMetrics();
    updateBatchCounter();
    if (auth.init) await auth.init();
    var existingSession = auth.fetchActiveSession
      ? await auth.fetchActiveSession()
      : auth.getActiveSession();
    if (existingSession) {
      enterApp(existingSession);
    } else {
      appShell.hidden = true;
      authScreen.hidden = true;
      if (landingScreen) landingScreen.hidden = false;
      validateRegisterForm(false);
      resetResultPanel();
    }
    window.__TEXTVIBE_APP_READY = true;
  })();
})();
