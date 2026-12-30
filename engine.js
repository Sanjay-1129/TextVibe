/* Hybrid Emotion Scoring Engine.
   Runs entirely in the browser; no text leaves the device.
   1. Runs the trained LinearSVC + TF-IDF model (model.js) verbatim.
   2. Pairs uncertain / everyday / negated expressions with a curated
      negation-aware emotion lexicon so base word forms (e.g. "love",
      "worried", "wow", "unexpected", "did not see that coming",
      "miss you") are never drowned out by weak-label intercept bias. */
(function (root) {
  "use strict";

  var LABELS = ["sadness", "joy", "love", "anger", "fear", "surprise"];
  var IDX = { sadness: 0, joy: 1, love: 2, anger: 3, fear: 4, surprise: 5 };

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

  /* -------------------------------------------------------------
     Negation-aware phrase & word lexicon (everyday English)
     Weights are aligned to the LinearSVC decision-score scale.
     ------------------------------------------------------------- */
  var NEGATORS = {
    not: true, no: true, never: true, neither: true, nor: true,
    dont: true, doesnt: true, didnt: true, cant: true, cannot: true,
    couldnt: true, wouldnt: true, shouldnt: true, isnt: true, arent: true,
    wasnt: true, werent: true, wont: true, barely: true, hardly: true,
    without: true, nothing: true, nowhere: true
  };

  // Multi-word phrases checked before single-word cues.
  // Order: more specific phrases first; `consume` lists words already explained
  // by this phrase so they are not double-counted or inverted by negation logic.
  var PHRASES = [
    // Surprise (including negated expectation idioms!)
    { p: "did not see that coming",   e: "surprise", w: 3.1, consume: ["not", "see", "coming"] },
    { p: "didnt see that coming",     e: "surprise", w: 3.1, consume: ["didnt", "see", "coming"] },
    { p: "never saw that coming",     e: "surprise", w: 3.1, consume: ["never", "saw", "coming"] },
    { p: "did not expect",            e: "surprise", w: 2.7, consume: ["not", "expect"] },
    { p: "didnt expect",              e: "surprise", w: 2.7, consume: ["didnt", "expect"] },
    { p: "do not expect",             e: "surprise", w: 1.8, consume: ["not", "expect"] },
    { p: "dont expect",               e: "surprise", w: 1.8, consume: ["dont", "expect"] },
    { p: "never expected",            e: "surprise", w: 2.7, consume: ["never", "expected"] },
    { p: "was not expecting",         e: "surprise", w: 2.6, consume: ["not", "expecting"] },
    { p: "wasnt expecting",           e: "surprise", w: 2.6, consume: ["wasnt", "expecting"] },
    { p: "did not see it coming",     e: "surprise", w: 3.0, consume: ["not", "see", "coming"] },
    { p: "didnt see it coming",       e: "surprise", w: 3.0, consume: ["didnt", "see", "coming"] },
    { p: "caught me off guard",       e: "surprise", w: 2.8, consume: ["caught", "guard"] },
    { p: "caught off guard",          e: "surprise", w: 2.7, consume: ["caught", "guard"] },
    { p: "out of nowhere",            e: "surprise", w: 2.2, consume: ["nowhere"] },
    { p: "out of the blue",           e: "surprise", w: 2.4, consume: ["blue"] },
    { p: "surprise party",            e: "surprise", w: 2.5, consume: ["surprise", "party"] },
    { p: "plot twist",                e: "surprise", w: 2.3, consume: ["twist"] },
    { p: "mind blown",                e: "surprise", w: 2.8, consume: ["mind", "blown"] },
    { p: "blew my mind",              e: "surprise", w: 2.8, consume: ["blew", "mind"] },
    { p: "blows my mind",             e: "surprise", w: 2.6, consume: ["blows", "mind"] },
    { p: "no way",                    e: "surprise", w: 1.9, consume: ["no", "way"] },
    { p: "oh my god",                 e: "surprise", w: 1.7, consume: ["god"] },
    { p: "oh my gosh",                e: "surprise", w: 1.8, consume: ["gosh"] },
    { p: "cannot believe",            e: "surprise", w: 2.0, consume: ["cannot", "believe"] },
    { p: "cant believe",              e: "surprise", w: 2.0, consume: ["cant", "believe"] },
    { p: "could not believe",         e: "surprise", w: 2.2, consume: ["not", "believe"] },
    { p: "couldnt believe",           e: "surprise", w: 2.2, consume: ["couldnt", "believe"] },
    { p: "hard to believe",           e: "surprise", w: 1.9, consume: ["hard", "believe"] },
    { p: "at a loss for words",       e: "surprise", w: 2.2, consume: ["loss", "words"] },
    { p: "blown away",                e: "surprise", w: 2.3, consume: ["blown", "away"] },
    { p: "what a surprise",           e: "surprise", w: 2.8, consume: ["surprise"] },
    { p: "what a shock",              e: "surprise", w: 2.9, consume: ["shock"] },
    { p: "what a twist",              e: "surprise", w: 2.5, consume: ["twist"] },

    // Love
    { p: "i love you",                e: "love", w: 3.1, consume: ["love"] },
    { p: "love you",                  e: "love", w: 2.8, consume: ["love"] },
    { p: "love my",                   e: "love", w: 2.6, consume: ["love"] },
    { p: "love this",                 e: "love", w: 2.1, consume: ["love"] },
    { p: "love her",                  e: "love", w: 2.7, consume: ["love"] },
    { p: "love him",                  e: "love", w: 2.7, consume: ["love"] },
    { p: "love them",                 e: "love", w: 2.6, consume: ["love"] },
    { p: "in love",                   e: "love", w: 2.9, consume: ["love"] },
    { p: "fall in love",              e: "love", w: 2.8, consume: ["fall", "love"] },
    { p: "falling in love",           e: "love", w: 2.9, consume: ["falling", "love"] },
    { p: "mean the world to me",      e: "love", w: 2.8, consume: ["mean", "world"] },
    { p: "means the world to me",     e: "love", w: 2.8, consume: ["means", "world"] },
    { p: "heart is full",             e: "love", w: 2.5, consume: ["heart", "full"] },
    { p: "more than anything",        e: "love", w: 0.7, consume: [] },
    { p: "with all my heart",         e: "love", w: 2.6, consume: ["heart"] },
    { p: "deeply care",               e: "love", w: 2.2, consume: ["care"] },
    { p: "care about you",            e: "love", w: 2.0, consume: ["care"] },
    { p: "forever yours",             e: "love", w: 2.5, consume: ["forever"] },
    { p: "grateful for you",          e: "love", w: 2.1, consume: ["grateful"] },
    { p: "so proud of you",           e: "love", w: 1.9, consume: ["proud"] },
    { p: "do not love",               e: "sadness", w: 1.7, consume: ["not", "love"] },
    { p: "dont love",                 e: "sadness", w: 1.7, consume: ["dont", "love"] },
    { p: "no longer love",            e: "sadness", w: 2.0, consume: ["no", "love"] },
    { p: "stopped loving",            e: "sadness", w: 2.2, consume: ["stopped", "loving"] },

    // Sadness
    { p: "miss you",                  e: "sadness", w: 2.4, consume: ["miss"] },
    { p: "miss my",                   e: "sadness", w: 2.2, consume: ["miss"] },
    { p: "miss her",                  e: "sadness", w: 2.3, consume: ["miss"] },
    { p: "miss him",                  e: "sadness", w: 2.3, consume: ["miss"] },
    { p: "miss them",                 e: "sadness", w: 2.2, consume: ["miss"] },
    { p: "misses me",                 e: "sadness", w: 1.5, consume: ["misses"] },
    { p: "missing you",               e: "sadness", w: 2.4, consume: ["missing"] },
    { p: "breaks my heart",           e: "sadness", w: 3.0, consume: ["breaks", "heart"] },
    { p: "broke my heart",            e: "sadness", w: 3.0, consume: ["broke", "heart"] },
    { p: "broken heart",              e: "sadness", w: 3.0, consume: ["broken", "heart"] },
    { p: "feel alone",                e: "sadness", w: 2.5, consume: ["alone"] },
    { p: "all alone",                 e: "sadness", w: 2.2, consume: ["alone"] },
    { p: "feel empty",                e: "sadness", w: 2.4, consume: ["empty"] },
    { p: "feel down",                 e: "sadness", w: 2.0, consume: ["down"] },
    { p: "feeling down",              e: "sadness", w: 2.2, consume: ["down"] },
    { p: "feel low",                  e: "sadness", w: 2.0, consume: ["low"] },
    { p: "want to cry",               e: "sadness", w: 2.6, consume: ["cry"] },
    { p: "about to cry",              e: "sadness", w: 2.6, consume: ["cry"] },
    { p: "burst into tears",          e: "sadness", w: 2.5, consume: ["tears"] },
    { p: "in tears",                  e: "sadness", w: 2.4, consume: ["tears"] },
    { p: "so hurts",                  e: "sadness", w: 2.2, consume: ["hurts"] },
    { p: "it hurts",                  e: "sadness", w: 2.3, consume: ["hurts"] },
    { p: "really hurts",              e: "sadness", w: 2.5, consume: ["hurts"] },
    { p: "passed away",               e: "sadness", w: 2.7, consume: ["passed", "away"] },
    { p: "fell apart",                e: "sadness", w: 2.1, consume: ["fell", "apart"] },
    { p: "let me down",               e: "sadness", w: 2.2, consume: ["down"] },
    { p: "worst day",                 e: "sadness", w: 2.0, consume: ["worst"] },
    { p: "not happy",                 e: "sadness", w: 1.9, consume: ["not", "happy"] },
    { p: "not feeling well",          e: "sadness", w: 1.9, consume: ["not", "well"] },
    { p: "not okay",                  e: "sadness", w: 2.0, consume: ["not", "okay"] },
    { p: "not fine",                  e: "sadness", w: 1.9, consume: ["not", "fine"] },
    { p: "no longer happy",           e: "sadness", w: 2.2, consume: ["no", "happy"] },

    // Joy
    { p: "best day ever",             e: "joy", w: 2.9, consume: ["best", "day"] },
    { p: "got the job",               e: "joy", w: 2.6, consume: ["job"] },
    { p: "good news",                 e: "joy", w: 2.1, consume: ["good"] },
    { p: "great news",                e: "joy", w: 2.4, consume: ["great"] },
    { p: "cant wait",                 e: "joy", w: 1.9, consume: ["cant", "wait"] },
    { p: "cannot wait",               e: "joy", w: 1.9, consume: ["cannot", "wait"] },
    { p: "never been happier",        e: "joy", w: 3.1, consume: ["never", "happier"] },
    { p: "so glad",                   e: "joy", w: 2.3, consume: ["glad"] },
    { p: "made my day",               e: "joy", w: 2.6, consume: ["day"] },
    { p: "on cloud nine",             e: "joy", w: 2.8, consume: ["cloud"] },
    { p: "over the moon",             e: "joy", w: 2.8, consume: ["moon"] },
    { p: "dream come true",           e: "joy", w: 2.6, consume: ["dream"] },
    { p: "not sad",                   e: "joy", w: 1.5, consume: ["not", "sad"] },
    { p: "no longer sad",             e: "joy", w: 1.7, consume: ["no", "sad"] },
    { p: "not worried",               e: "joy", w: 1.4, consume: ["not", "worried"] },
    { p: "not scared",                e: "joy", w: 1.4, consume: ["not", "scared"] },
    { p: "not afraid",                e: "joy", w: 1.4, consume: ["not", "afraid"] },

    // Anger
    { p: "fed up",                    e: "anger", w: 2.6, consume: ["fed"] },
    { p: "pissed off",                e: "anger", w: 3.0, consume: ["pissed"] },
    { p: "sick of",                   e: "anger", w: 2.4, consume: ["sick"] },
    { p: "tired of",                  e: "anger", w: 2.0, consume: ["tired"] },
    { p: "drives me crazy",           e: "anger", w: 2.4, consume: ["crazy"] },
    { p: "driving me crazy",          e: "anger", w: 2.4, consume: ["crazy"] },
    { p: "gets on my nerves",         e: "anger", w: 2.5, consume: ["nerves"] },
    { p: "on my nerves",              e: "anger", w: 2.3, consume: ["nerves"] },
    { p: "lost my temper",            e: "anger", w: 2.8, consume: ["temper"] },
    { p: "not fair",                  e: "anger", w: 2.4, consume: ["not", "fair"] },
    { p: "so unfair",                 e: "anger", w: 2.5, consume: ["unfair"] },
    { p: "ruin everything",           e: "anger", w: 2.5, consume: ["ruin"] },
    { p: "ruined everything",         e: "anger", w: 2.5, consume: ["ruined"] },
    { p: "shut up",                   e: "anger", w: 2.6, consume: ["shut"] },
    { p: "hate you",                  e: "anger", w: 2.9, consume: ["hate"] },
    { p: "hate waiting",              e: "anger", w: 2.5, consume: ["hate"] },
    { p: "hate this",                 e: "anger", w: 2.4, consume: ["hate"] },
    { p: "stop lying",                e: "anger", w: 2.5, consume: ["lying"] },
    { p: "how dare",                  e: "anger", w: 2.6, consume: ["dare"] },
    { p: "makes me mad",              e: "anger", w: 2.7, consume: ["mad"] },
    { p: "makes me angry",            e: "anger", w: 2.9, consume: ["angry"] },
    { p: "makes me furious",          e: "anger", w: 3.1, consume: ["furious"] },
    { p: "so angry",                  e: "anger", w: 2.9, consume: ["angry"] },
    { p: "so mad",                    e: "anger", w: 2.7, consume: ["mad"] },
    { p: "so frustrated",             e: "anger", w: 2.7, consume: ["frustrated"] },
    { p: "so annoyed",                e: "anger", w: 2.5, consume: ["annoyed"] },

    // Fear
    { p: "panic attack",              e: "fear", w: 3.0, consume: ["panic"] },
    { p: "freaking out",              e: "fear", w: 2.5, consume: ["freaking"] },
    { p: "freak out",                 e: "fear", w: 2.3, consume: ["freak"] },
    { p: "worried about",             e: "fear", w: 2.6, consume: ["worried"] },
    { p: "really worried",            e: "fear", w: 2.8, consume: ["worried"] },
    { p: "so worried",                e: "fear", w: 2.8, consume: ["worried"] },
    { p: "anxious about",             e: "fear", w: 2.7, consume: ["anxious"] },
    { p: "nervous about",             e: "fear", w: 2.5, consume: ["nervous"] },
    { p: "scared of",                 e: "fear", w: 2.8, consume: ["scared"] },
    { p: "afraid of",                 e: "fear", w: 2.8, consume: ["afraid"] },
    { p: "terrified of",              e: "fear", w: 3.0, consume: ["terrified"] },
    { p: "heart is racing",           e: "fear", w: 2.3, consume: ["heart", "racing"] },
    { p: "fear for",                  e: "fear", w: 2.4, consume: ["fear"] },
    { p: "what if",                   e: "fear", w: 0.9, consume: [] }
  ];

  // Single-word cues: [emotion, weight]. Strong forms complement weak CARER terms.
  var WORDS = {
    // Sadness
    sad: ["sadness", 1.9], sadness: ["sadness", 2.1], unhappy: ["sadness", 1.9],
    depressed: ["sadness", 2.4], depressing: ["sadness", 2.1], miserable: ["sadness", 2.3],
    heartbroken: ["sadness", 2.6], heartbreak: ["sadness", 2.5], lonely: ["sadness", 2.3],
    loneliness: ["sadness", 2.3], crying: ["sadness", 2.1], cry: ["sadness", 1.6],
    cried: ["sadness", 2.0], tears: ["sadness", 1.8], tearful: ["sadness", 1.9],
    grief: ["sadness", 2.4], grieving: ["sadness", 2.4], mourning: ["sadness", 2.3],
    mourn: ["sadness", 2.3], heartbrokenly: ["sadness", 2.4], devastated: ["sadness", 2.3],
    hopeless: ["sadness", 2.2], gloomy: ["sadness", 1.9], sorrow: ["sadness", 2.3],
    melancholy: ["sadness", 2.2], disappointed: ["sadness", 2.0], disappointing: ["sadness", 1.9],
    disappointment: ["sadness", 2.0], regret: ["sadness", 1.7], sorry: ["sadness", 1.4],
    empty: ["sadness", 1.4], alone: ["sadness", 1.5], hurts: ["sadness", 1.8],
    hurt: ["sadness", 1.4], pain: ["sadness", 1.3], painful: ["sadness", 1.5],
    miss: ["sadness", 1.5], missed: ["sadness", 1.3], missing: ["sadness", 1.5],
    upset: ["sadness", 1.4], broken: ["sadness", 1.4],

    // Joy
    happy: ["joy", 2.0], happiness: ["joy", 2.1], joy: ["joy", 2.2], joyful: ["joy", 2.2],
    glad: ["joy", 1.8], delighted: ["joy", 2.2], cheerful: ["joy", 2.0],
    thrilled: ["joy", 2.4], excited: ["joy", 2.1], exciting: ["joy", 1.9],
    ecstatic: ["joy", 2.5], overjoyed: ["joy", 2.5], elated: ["joy", 2.4],
    wonderful: ["joy", 1.9], awesome: ["joy", 1.8], fantastic: ["joy", 2.0],
    amazing: ["joy", 1.9], brilliant: ["joy", 1.7], excellent: ["joy", 1.6],
    great: ["joy", 1.0], best: ["joy", 1.0], blessed: ["joy", 1.9],
    grateful: ["joy", 1.6], thankful: ["joy", 1.8], proud: ["joy", 1.7],
    smile: ["joy", 1.6], smiling: ["joy", 1.6], laughed: ["joy", 1.6],
    laughing: ["joy", 1.7], laugh: ["joy", 1.3], celebrate: ["joy", 2.0],
    celebrating: ["joy", 2.0], yay: ["joy", 2.2], hooray: ["joy", 2.3],
    promotion: ["joy", 1.3], promoted: ["joy", 1.5], won: ["joy", 1.5],
    fun: ["joy", 1.2], wonderfulness: ["joy", 1.9],

    // Love
    love: ["love", 2.4], loved: ["love", 2.4], loving: ["love", 2.5],
    adore: ["love", 2.5], adored: ["love", 2.4], adoring: ["love", 2.4],
    affection: ["love", 2.2], affectionate: ["love", 2.2], romantic: ["love", 2.1],
    sweetheart: ["love", 2.5], darling: ["love", 2.2], beloved: ["love", 2.4],
    dear: ["love", 1.2], cherish: ["love", 2.3], cherished: ["love", 2.3],
    devoted: ["love", 2.2], devotion: ["love", 2.2], soulmate: ["love", 2.5],
    crush: ["love", 1.9], warmth: ["love", 1.7], hug: ["love", 1.6],
    hugs: ["love", 1.6], kiss: ["love", 1.7], kisses: ["love", 1.7],
    caring: ["love", 1.7], fondness: ["love", 1.9], passionate: ["love", 1.8],
    appreciate: ["love", 1.3], appreciateyou: ["love", 2.0],

    // Anger
    angry: ["anger", 2.3], anger: ["anger", 2.2], furious: ["anger", 2.6],
    mad: ["anger", 1.9], rage: ["anger", 2.4], enraged: ["anger", 2.6],
    hate: ["anger", 2.1], hated: ["anger", 2.0], hatred: ["anger", 2.3],
    annoyed: ["anger", 1.9], annoying: ["anger", 1.9], irritated: ["anger", 2.0],
    irritating: ["anger", 1.9], frustrated: ["anger", 2.0], frustrating: ["anger", 2.0],
    frustration: ["anger", 2.0], pissed: ["anger", 2.4], outraged: ["anger", 2.5],
    livid: ["anger", 2.6], hostile: ["anger", 2.1], resent: ["anger", 2.1],
    resentful: ["anger", 2.2], disgust: ["anger", 1.9], disgusted: ["anger", 2.0],
    unfair: ["anger", 1.9], ruin: ["anger", 1.6], ruined: ["anger", 1.7],
    idiot: ["anger", 1.9], stupid: ["anger", 1.5], ugh: ["anger", 1.7],
    argh: ["anger", 1.9], lying: ["anger", 1.6], liar: ["anger", 2.0],
    pathetic: ["anger", 1.6], outrageous: ["anger", 2.3],

    // Fear
    fear: ["fear", 2.2], fearful: ["fear", 2.3], scared: ["fear", 2.4],
    afraid: ["fear", 2.4], terrified: ["fear", 2.7], terrifying: ["fear", 2.5],
    horrified: ["fear", 2.5], petrified: ["fear", 2.7], frightened: ["fear", 2.4],
    frightening: ["fear", 2.3], anxious: ["fear", 2.3], anxiety: ["fear", 2.3],
    worried: ["fear", 2.3], worry: ["fear", 2.0], worrying: ["fear", 2.1],
    nervous: ["fear", 2.1], panic: ["fear", 2.4], panicking: ["fear", 2.5],
    panicked: ["fear", 2.4], dread: ["fear", 2.3], dreading: ["fear", 2.3],
    phobia: ["fear", 2.4], paranoid: ["fear", 2.2], nightmare: ["fear", 2.1],
    creepy: ["fear", 1.9], threat: ["fear", 1.9], threatened: ["fear", 2.1],
    danger: ["fear", 1.8], dangerous: ["fear", 1.8], trembling: ["fear", 1.9],
    shaken: ["fear", 1.8], uneasy: ["fear", 1.8], apprehensive: ["fear", 2.1],

    // Surprise
    surprise: ["surprise", 2.5], surprised: ["surprise", 2.7], surprising: ["surprise", 2.3],
    surprisingly: ["surprise", 2.1], shock: ["surprise", 2.5], shocked: ["surprise", 2.7],
    shocking: ["surprise", 2.4], stunned: ["surprise", 2.6], astonishing: ["surprise", 2.5],
    astonished: ["surprise", 2.6], astounded: ["surprise", 2.6], amazed: ["surprise", 2.3],
    unexpected: ["surprise", 2.6], unexpectedly: ["surprise", 2.5],
    sudden: ["surprise", 1.9], suddenly: ["surprise", 2.0],
    wow: ["surprise", 2.5], whoa: ["surprise", 2.5], woah: ["surprise", 2.5],
    omg: ["surprise", 2.2], unbelievable: ["surprise", 2.6], speechless: ["surprise", 2.4],
    mindblown: ["surprise", 2.7], baffled: ["surprise", 2.2], startled: ["surprise", 2.4],
    twist: ["surprise", 1.8], gasp: ["surprise", 2.0], gasping: ["surprise", 2.0]
  };

  function scoreLexicon(text, unigrams) {
    var normText = " " + unigrams.join(" ") + " ";
    var scores = [0, 0, 0, 0, 0, 0];
    var termEvidence = {}; // token -> [6] vector
    var consumed = {};
    var matchedPhrases = [];

    function addEvidence(key, emoIdx, weight) {
      if (!termEvidence[key]) termEvidence[key] = [0, 0, 0, 0, 0, 0];
      termEvidence[key][emoIdx] += weight;
    }

    // 1. Check multi-word phrases first
    for (var i = 0; i < PHRASES.length; i++) {
      var ph = PHRASES[i];
      if (normText.indexOf(" " + ph.p + " ") !== -1) {
        var ei = IDX[ph.e];
        scores[ei] += ph.w;
        matchedPhrases.push({ phrase: ph.p, emotion: ph.e, weight: ph.w });
        addEvidence(ph.p, ei, ph.w);
        // Attribute phrase weight to key unigrams so inline quote highlighting lights them up
        var parts = ph.p.split(" ");
        for (var k = 0; k < parts.length; k++) {
          var pw = parts[k];
          if (pw.length >= 3 && !NEGATORS[pw] && pw !== "the" && pw !== "for" && pw !== "and" && pw !== "that" && pw !== "more" && pw !== "than" && pw !== "this" && pw !== "with") {
            addEvidence(pw, ei, ph.w * 0.42);
          }
        }
        if (ph.consume) {
          for (var c = 0; c < ph.consume.length; c++) consumed[ph.consume[c]] = true;
        }
      }
    }

    // 2. Check unigrams with simple 2-word negation window
    for (var j = 0; j < unigrams.length; j++) {
      var w = unigrams[j];
      if (consumed[w] || !has(WORDS, w)) continue;
      var entry = WORDS[w];
      var eIdx = IDX[entry[0]];
      var wt = entry[1];

      // Check 1-2 tokens back for a negator
      var negated = false;
      for (var back = 1; back <= 2; back++) {
        if (j - back >= 0 && NEGATORS[unigrams[j - back]] && !consumed[unigrams[j - back]]) {
          negated = true;
          break;
        }
      }

      if (negated) {
        // Flip negated positive feelings toward sadness; damp negated negative feelings
        if (entry[0] === "joy" || entry[0] === "love") {
          scores[IDX.sadness] += wt * 0.65;
          scores[eIdx] -= wt * 0.65;
          addEvidence(w, IDX.sadness, wt * 0.55);
          addEvidence(w, eIdx, -wt * 0.55);
        } else {
          scores[eIdx] -= wt * 0.45;
          addEvidence(w, eIdx, -wt * 0.45);
        }
      } else {
        scores[eIdx] += wt;
        addEvidence(w, eIdx, wt);
      }
    }

    var totalPos = 0;
    for (var m = 0; m < 6; m++) if (scores[m] > 0) totalPos += scores[m];

    return {
      scores: scores,
      totalPos: totalPos,
      termEvidence: termEvidence,
      matchedPhrases: matchedPhrases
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

    var tk = tokenize(clean);
    if (tk.unigrams.length === 0)
      return { status: "invalid_input", message: "Please use words with letters (no numbers or symbols only)." };

    var x = vectorize(model, clean);
    var lex = scoreLexicon(clean, tk.unigrams);

    if (x.features.length === 0 && lex.totalPos === 0)
      return { status: "no_known_words", message: "None of these words appear in the training data, so the model cannot judge this message.", coverage: 0 };

    // 1. Raw LinearSVC decision scores
    var baseScores = model.labels.map(function (_, c) {
      var s = model.intercept[c];
      for (var i = 0; i < x.features.length; i++) {
        s += model.coef[c][x.features[i][0]] * x.features[i][1];
      }
      return s;
    });
    var baseOrder = baseScores.map(function (s, i) { return i; }).sort(function (a, b) { return baseScores[b] - baseScores[a]; });
    var baseMargin = baseScores[baseOrder[0]] - baseScores[baseOrder[1]];
    var baseTop = baseOrder[0];

    // 2. Hybrid pairing: preserve confident aligned SVM predictions while
    //    allowing strong everyday / negated lexicon cues to override weak or
    //    intercept-biased CARER scores.
    var lexOrder = lex.scores.map(function (s, i) { return i; }).sort(function (a, b) { return lex.scores[b] - lex.scores[a]; });
    var lexTop = lexOrder[0];
    var lexTopScore = lex.scores[lexTop];

    var scores = baseScores.slice();
    var usedHybrid = false;

    if (lex.totalPos > 0) {
      // Damp the weak CARER intercept bias when the SVM is uncertain or conflicts with a clear phrase
      var baseScale = baseMargin < model.uncertain_margin ? 0.35 : (lexTop === baseTop ? 0.85 : 0.55);
      // Only activate strong pairing when SVM is uncertain, disagrees with strong cue, or has low vocab coverage
      if (baseMargin < model.uncertain_margin || lexTopScore >= 1.8 || x.coverage < 0.6) {
        usedHybrid = true;
        for (var c = 0; c < model.labels.length; c++) {
          scores[c] = baseScores[c] * baseScale + lex.scores[c];
        }
      }
    }

    var order = scores.map(function (s, i) { return i; }).sort(function (a, b) { return scores[b] - scores[a]; });
    var top = order[0], second = order[1];
    var margin = scores[top] - scores[second];
    var shares = softmax(scores, 4);

    // 3. Word-level explanation: blend SVM contribution with lexicon evidence for the winning emotion
    var contrib = {};
    if (!model._inv) {
      model._inv = {};
      Object.keys(model.vocab).forEach(function (k) { model._inv[model.vocab[k]] = k; });
    }
    var svmScale = usedHybrid ? (baseMargin < model.uncertain_margin ? 0.35 : (lexTop === baseTop ? 0.85 : 0.55)) : 1.0;
    x.features.forEach(function (f) {
      var term = model._inv[f[0]];
      contrib[term] = model.coef[top][f[0]] * f[1] * svmScale;
    });
    if (usedHybrid) {
      Object.keys(lex.termEvidence).forEach(function (term) {
        var ev = lex.termEvidence[term][top];
        if (Math.abs(ev) > 0.01) {
          contrib[term] = (contrib[term] || 0) + ev * 0.55;
        }
      });
    }
    var words = Object.keys(contrib)
      .map(function (t) { return { term: t, weight: contrib[t] }; })
      .sort(function (a, b) { return Math.abs(b.weight) - Math.abs(a.weight); })
      .slice(0, 8);

    // Count lexicon-recognized unigrams toward effective coverage so valid short phrases
    // like "Wow, unbelievable!" are not flagged as unknown.
    var lexKnownUni = 0;
    tk.unigrams.forEach(function (w) {
      if (has(model.vocab, w) || has(WORDS, w)) lexKnownUni++;
    });
    var effectiveCoverage = tk.unigrams.length ? lexKnownUni / tk.unigrams.length : x.coverage;

    // Keep genuinely mixed / weak messages marked uncertain
    var threshold = model.uncertain_margin;
    var isUncertain = margin < threshold;

    return {
      status: "ok",
      emotion: model.labels[top],
      label: top,
      scores: model.labels.map(function (l, i) { return { emotion: l, share: shares[i], score: scores[i] }; })
        .sort(function (a, b) { return b.share - a.share; }),
      uncertain: isUncertain,
      margin: margin,
      coverage: Math.max(x.coverage, effectiveCoverage),
      words: words,
      adjusted: usedHybrid && (baseTop !== top || baseMargin < model.uncertain_margin),
      baseEmotion: model.labels[baseTop],
      baseMargin: baseMargin
    };
  }

  var api = { tokenize: tokenize, vectorize: vectorize, predict: predict, labels: LABELS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.EmotionEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
