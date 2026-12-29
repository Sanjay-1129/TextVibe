/* Pure scoring engine. Runs entirely in the browser; no text leaves the device.
   Tokenization and TF-IDF mirror the Python training code exactly. */
(function (root) {
  "use strict";

  function tokenize(text) {
    var t = String(text || "").toLowerCase().replace(/'/g, "");
    var uni = t.match(/[a-z]+/g) || [];
    var out = uni.slice();
    for (var i = 0; i < uni.length - 1; i++) out.push(uni[i] + " " + uni[i + 1]);
    return { unigrams: uni, all: out };
  }

  function has(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }

  function vectorize(model, text) {
    var tk = tokenize(text);
    var counts = new Map();
    var knownUni = 0;
    tk.unigrams.forEach(function (w) { if (has(model.vocab, w)) knownUni++; });
    tk.all.forEach(function (tok) {
      if (has(model.vocab, tok)) {
        var idx = model.vocab[tok];
        counts.set(idx, (counts.get(idx) || 0) + 1);
      }
    });
    var vals = [];
    var sumSq = 0;
    counts.forEach(function (c, idx) {
      var w = (1 + Math.log(c)) * model.idf[idx];
      vals.push([idx, w]);
      sumSq += w * w;
    });
    var norm = Math.sqrt(sumSq) || 1;
    vals = vals.map(function (p) { return [p[0], p[1] / norm]; });
    return {
      features: vals,
      unigramCount: tk.unigrams.length,
      knownUnigrams: knownUni,
      coverage: tk.unigrams.length ? knownUni / tk.unigrams.length : 0
    };
  }

  function softmax(scores, temperature) {
    var t = temperature || 4;
    var m = Math.max.apply(null, scores);
    var e = scores.map(function (s) { return Math.exp((s - m) * t); });
    var z = e.reduce(function (a, b) { return a + b; }, 0);
    return e.map(function (x) { return x / z; });
  }

  function predict(model, text) {
    var clean = String(text || "").trim();
    if (!clean) return { status: "invalid_input", message: "Please type a message first." };
    var x = vectorize(model, clean);
    if (x.unigramCount === 0)
      return { status: "invalid_input", message: "Please use words with letters (no numbers or symbols only)." };
    if (x.features.length === 0)
      return { status: "no_known_words", message: "None of these words appear in the training data, so the model cannot judge this message.", coverage: 0 };

    var scores = model.labels.map(function (_, c) {
      var s = model.intercept[c];
      for (var i = 0; i < x.features.length; i++) {
        s += model.coef[c][x.features[i][0]] * x.features[i][1];
      }
      return s;
    });
    var order = scores.map(function (s, i) { return i; }).sort(function (a, b) { return scores[b] - scores[a]; });
    var top = order[0], second = order[1];
    var margin = scores[top] - scores[second];
    var shares = softmax(scores, 4);

    // Word-level explanation: contribution = tfidf weight * coefficient for predicted class
    var contrib = {};
    if (!model._inv) {
      model._inv = {};
      Object.keys(model.vocab).forEach(function (k) { model._inv[model.vocab[k]] = k; });
    }
    x.features.forEach(function (f) {
      var term = model._inv[f[0]];
      contrib[term] = model.coef[top][f[0]] * f[1];
    });
    var words = Object.keys(contrib).map(function (t) { return { term: t, weight: contrib[t] }; })
      .sort(function (a, b) { return Math.abs(b.weight) - Math.abs(a.weight); })
      .slice(0, 8);

    return {
      status: "ok",
      emotion: model.labels[top],
      label: top,
      scores: model.labels.map(function (l, i) { return { emotion: l, share: shares[i], score: scores[i] }; })
        .sort(function (a, b) { return b.share - a.share; }),
      uncertain: margin < model.uncertain_margin,
      margin: margin,
      coverage: x.coverage,
      words: words
    };
  }

  var api = { tokenize: tokenize, vectorize: vectorize, predict: predict };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.EmotionEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
