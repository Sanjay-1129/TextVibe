/* Dual-mode authentication & storage module for TextVibe.
   - Server mode (Render / Node + Neon PostgreSQL): uses secure same-origin
     /api/* endpoints with scrypt password hashing and HttpOnly session cookies.
   - Local mode (file:/// or static host): seamlessly falls back to browser
     localStorage/sessionStorage with Web Crypto PBKDF2-SHA-256 hashing. */
(function (root) {
  "use strict";

  var USERS_KEY = "emo_users_v1";
  var SESSION_KEY = "emo_session_v1";
  var PBKDF2_ITERATIONS = 100000;
  var SALT_BYTES = 16;
  var DERIVED_BITS = 256;
  var GENERIC_LOGIN_ERROR = "Incorrect username or password";
  var DUMMY_SALT_HEX = "00112233445566778899aabbccddeeff";

  var NAME_RE = /^[A-Za-z\u00C0-\u024F\s'-]+$/;
  var LETTER_RE = /[A-Za-z\u00C0-\u024F]/;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
  var PW_LETTER_RE = /[A-Za-z]/;
  var PW_NUMBER_RE = /\d/;

  // Active mode: "local" until init() confirms a live PostgreSQL API
  var mode = "local";
  var currentServerSession = null;

  function isServerMode() {
    return mode === "postgres";
  }

  function getMode() {
    return mode;
  }

  async function apiJson(url, options) {
    var opts = Object.assign(
      {
        credentials: "same-origin",
        headers: { "Accept": "application/json" }
      },
      options || {}
    );
    if (opts.body && typeof opts.body !== "string") {
      opts.headers = Object.assign({}, opts.headers, { "Content-Type": "application/json" });
      opts.body = JSON.stringify(opts.body);
    }
    var res = await fetch(url, opts);
    var data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    return { status: res.status, ok: res.ok, data: data };
  }

  // Probe backend once on startup (instant no-op on file:/// URLs)
  async function init() {
    if (typeof root.fetch !== "function" || !root.location || root.location.protocol === "file:") {
      mode = "local";
      return mode;
    }
    try {
      var res = await fetch("/api/health", {
        method: "GET",
        credentials: "same-origin",
        headers: { "Accept": "application/json" }
      });
      if (res.ok) {
        var data = await res.json();
        if (data && data.ok && data.db && data.backend === "postgres") {
          mode = "postgres";
          return mode;
        }
      }
    } catch (e) {
      // Static hosting or offline — fall back cleanly to local mode
    }
    mode = "local";
    return mode;
  }

  function hasWebCrypto() {
    if (isServerMode()) return true; // Server handles scrypt hashing
    return Boolean(
      root.crypto &&
      root.crypto.subtle &&
      typeof root.crypto.getRandomValues === "function" &&
      typeof root.TextEncoder === "function"
    );
  }

  function bytesToHex(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i++) {
      out += bytes[i].toString(16).padStart(2, "0");
    }
    return out;
  }

  function hexToBytes(hex) {
    var len = hex.length / 2;
    var out = new Uint8Array(len);
    for (var i = 0; i < len; i++) {
      out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function timingSafeEqual(a, b) {
    if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
      return false;
    }
    var diff = 0;
    for (var i = 0; i < a.length; i++) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }

  async function hashPassword(password, saltHex) {
    if (!root.crypto || !root.crypto.subtle) {
      throw new Error("Secure password hashing requires Web Crypto API (use a modern browser over https:// or localhost).");
    }
    var enc = new TextEncoder();
    var saltBytes = saltHex ? hexToBytes(saltHex) : root.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    var keyMaterial = await root.crypto.subtle.importKey(
      "raw",
      enc.encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveBits"]
    );
    var derived = await root.crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: saltBytes,
        iterations: PBKDF2_ITERATIONS,
        hash: "SHA-256"
      },
      keyMaterial,
      DERIVED_BITS
    );
    return {
      salt: bytesToHex(saltBytes),
      hash: bytesToHex(new Uint8Array(derived))
    };
  }

  function readUsers() {
    try {
      var raw = localStorage.getItem(USERS_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function writeUsers(users) {
    localStorage.setItem(USERS_KEY, JSON.stringify(users));
  }

  function findUserByUsername(username) {
    var target = String(username || "").toLowerCase();
    var users = readUsers();
    for (var i = 0; i < users.length; i++) {
      if (users[i] && typeof users[i].username === "string" && users[i].username.toLowerCase() === target) {
        return users[i];
      }
    }
    return null;
  }

  function findUserByEmail(email) {
    var target = String(email || "").trim().toLowerCase();
    var users = readUsers();
    for (var i = 0; i < users.length; i++) {
      if (users[i] && typeof users[i].email === "string" && users[i].email.toLowerCase() === target) {
        return users[i];
      }
    }
    return null;
  }

  function findUserByIdentifier(identifier) {
    var target = String(identifier || "").trim().toLowerCase();
    if (!target) return null;
    var users = readUsers();
    for (var i = 0; i < users.length; i++) {
      var u = users[i];
      if (!u) continue;
      if ((typeof u.username === "string" && u.username.toLowerCase() === target) ||
          (typeof u.email === "string" && u.email.toLowerCase() === target)) {
        return u;
      }
    }
    return null;
  }

  function saveLocalSession(username, persist) {
    var loginAt = new Date().toISOString();
    var payload = JSON.stringify({ username: username, loginAt: loginAt });
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
    if (persist) {
      localStorage.setItem(SESSION_KEY, payload);
    } else {
      sessionStorage.setItem(SESSION_KEY, payload);
    }
    return loginAt;
  }

  function clearLocalSession() {
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
  }

  async function clearSession() {
    currentServerSession = null;
    if (isServerMode()) {
      try {
        await apiJson("/api/auth/logout", { method: "POST" });
      } catch (e) {}
      return;
    }
    clearLocalSession();
  }

  function getActiveSession() {
    if (isServerMode()) return currentServerSession;
    var raw = null;
    var storageType = null;
    try {
      raw = localStorage.getItem(SESSION_KEY);
      if (raw) storageType = "local";
    } catch (e) {}
    if (!raw) {
      try {
        raw = sessionStorage.getItem(SESSION_KEY);
        if (raw) storageType = "session";
      } catch (e) {}
    }
    if (!raw) return null;
    try {
      var session = JSON.parse(raw);
      if (!session || typeof session.username !== "string" || typeof session.loginAt !== "string") {
        clearLocalSession();
        return null;
      }
      var user = findUserByUsername(session.username);
      if (!user) {
        clearLocalSession();
        return null;
      }
      return {
        username: user.username,
        name: user.name,
        email: user.email,
        createdAt: user.createdAt || null,
        loginAt: session.loginAt,
        storage: storageType,
        isAdmin: false,
        backend: "local"
      };
    } catch (e) {
      clearLocalSession();
      return null;
    }
  }

  async function fetchActiveSession() {
    if (!isServerMode()) return getActiveSession();
    try {
      var res = await apiJson("/api/auth/me", { method: "GET" });
      if (res.ok && res.data && res.data.session) {
        currentServerSession = res.data.session;
        return currentServerSession;
      }
    } catch (e) {}
    currentServerSession = null;
    return null;
  }

  // Validators (uniqueness checked locally in local mode; server checks uniqueness in postgres mode)
  function validateName(value) {
    var v = String(value || "").trim();
    if (!v) return "Full name is required.";
    if (v.length < 2) return "Full name must be at least 2 characters.";
    if (v.length > 60) return "Full name must be 60 characters or fewer.";
    if (!NAME_RE.test(v) || !LETTER_RE.test(v)) {
      return "Use only letters, spaces, hyphens, and apostrophes.";
    }
    return "";
  }

  function validateEmail(value, checkUnique) {
    var v = String(value || "").trim();
    if (!v) return "Email address is required.";
    if (v.length > 254 || v.indexOf("..") !== -1 || !EMAIL_RE.test(v)) {
      return "Enter a valid email address.";
    }
    if (checkUnique && !isServerMode() && findUserByEmail(v)) {
      return "An account with this email already exists.";
    }
    return "";
  }

  function validateUsername(value, checkUnique) {
    var v = String(value || "");
    if (!v) return "Username is required.";
    if (/\s/.test(v)) return "Username cannot contain spaces.";
    if (v.length < 3) return "Username must be at least 3 characters.";
    if (v.length > 20) return "Username must be 20 characters or fewer.";
    if (!USERNAME_RE.test(v)) return "Use only letters, numbers, and underscores.";
    if (checkUnique && !isServerMode() && findUserByUsername(v)) {
      return "This username is already taken.";
    }
    return "";
  }

  function validatePassword(value) {
    var v = String(value || "");
    if (!v) return "Password is required.";
    if (v.length < 8) return "Password must be at least 8 characters.";
    if (!PW_LETTER_RE.test(v)) return "Password must include at least one letter.";
    if (!PW_NUMBER_RE.test(v)) return "Password must include at least one number.";
    return "";
  }

  function validateConfirmPassword(password, confirmPassword) {
    var c = String(confirmPassword || "");
    if (!c) return "Please confirm your password.";
    if (c !== String(password || "")) return "Passwords do not match.";
    return "";
  }

  function scorePassword(value) {
    var v = String(value || "");
    var reqs = {
      length: v.length >= 8,
      letter: PW_LETTER_RE.test(v),
      number: PW_NUMBER_RE.test(v)
    };
    if (!v) return { level: 0, label: "", reqs: reqs };

    var score = 0;
    if (reqs.length) score++;
    if (v.length >= 12) score++;
    if (/[a-z]/.test(v) && /[A-Z]/.test(v)) score++;
    if (reqs.number && reqs.letter) score++;
    if (/[^A-Za-z0-9]/.test(v)) score++;

    if (!reqs.length || !reqs.letter || !reqs.number) {
      return { level: v.length >= 6 ? 2 : 1, label: v.length >= 6 ? "Fair" : "Weak", reqs: reqs };
    }
    if (score >= 5) return { level: 4, label: "Strong", reqs: reqs };
    if (score >= 3) return { level: 3, label: "Good", reqs: reqs };
    return { level: 2, label: "Fair", reqs: reqs };
  }

  async function registerUser(fields) {
    if (isServerMode()) {
      var res = await apiJson("/api/auth/register", {
        method: "POST",
        body: {
          name: fields.name,
          email: fields.email,
          username: fields.username,
          password: fields.password,
          confirmPassword: fields.confirmPassword
        }
      });
      if (!res.ok || !res.data || !res.data.ok) {
        return {
          ok: false,
          errors: (res.data && res.data.errors) || null,
          error: (res.data && res.data.error) || "Could not create account."
        };
      }
      currentServerSession = res.data.session;
      return { ok: true, session: currentServerSession };
    }

    var name = String(fields.name || "").trim();
    var email = String(fields.email || "").trim().toLowerCase();
    var username = String(fields.username || "");
    var password = String(fields.password || "");
    var confirmPassword = String(fields.confirmPassword || "");

    var errors = {
      name: validateName(name),
      email: validateEmail(email, true),
      username: validateUsername(username, true),
      password: validatePassword(password),
      confirmPassword: validateConfirmPassword(password, confirmPassword)
    };
    if (errors.name || errors.email || errors.username || errors.password || errors.confirmPassword) {
      return { ok: false, errors: errors };
    }

    var hashed = await hashPassword(password);
    var users = readUsers();
    var newUser = {
      name: name,
      email: email,
      username: username,
      salt: hashed.salt,
      hash: hashed.hash,
      createdAt: new Date().toISOString()
    };
    users.push(newUser);
    writeUsers(users);
    var loginAt = saveLocalSession(newUser.username, true);
    return {
      ok: true,
      session: {
        username: newUser.username,
        name: newUser.name,
        email: newUser.email,
        createdAt: newUser.createdAt,
        loginAt: loginAt,
        storage: "local",
        isAdmin: false,
        backend: "local"
      }
    };
  }

  async function loginUser(identifier, password, staySignedIn) {
    if (isServerMode()) {
      var res = await apiJson("/api/auth/login", {
        method: "POST",
        body: {
          identifier: identifier,
          password: password,
          staySignedIn: Boolean(staySignedIn)
        }
      });
      if (!res.ok || !res.data || !res.data.ok) {
        return { ok: false, error: (res.data && res.data.error) || GENERIC_LOGIN_ERROR };
      }
      currentServerSession = res.data.session;
      return { ok: true, session: currentServerSession };
    }

    var id = String(identifier || "").trim();
    var pw = String(password || "");
    if (!id || !pw) return { ok: false, error: GENERIC_LOGIN_ERROR };

    var user = findUserByIdentifier(id);
    if (!user || !user.salt || !user.hash) {
      await hashPassword(pw, DUMMY_SALT_HEX);
      return { ok: false, error: GENERIC_LOGIN_ERROR };
    }

    var attempt = await hashPassword(pw, user.salt);
    if (!timingSafeEqual(attempt.hash, user.hash)) {
      return { ok: false, error: GENERIC_LOGIN_ERROR };
    }

    var loginAt = saveLocalSession(user.username, Boolean(staySignedIn));
    return {
      ok: true,
      session: {
        username: user.username,
        name: user.name,
        email: user.email,
        createdAt: user.createdAt || null,
        loginAt: loginAt,
        storage: staySignedIn ? "local" : "session",
        isAdmin: false,
        backend: "local"
      }
    };
  }

  function getUserProfile(username) {
    if (isServerMode()) {
      if (!currentServerSession) return null;
      return {
        name: currentServerSession.name,
        email: currentServerSession.email,
        username: currentServerSession.username,
        createdAt: currentServerSession.createdAt || null,
        lastLoginAt: currentServerSession.lastLoginAt || null
      };
    }
    var user = findUserByUsername(username);
    if (!user) return null;
    return {
      name: user.name,
      email: user.email,
      username: user.username,
      createdAt: user.createdAt || null
    };
  }

  async function updateDisplayName(username, newName) {
    var cleaned = String(newName || "").trim();
    var err = validateName(cleaned);
    if (err) return { ok: false, error: err };

    if (isServerMode()) {
      var res = await apiJson("/api/auth/profile", {
        method: "PATCH",
        body: { name: cleaned }
      });
      if (!res.ok || !res.data || !res.data.ok) {
        return { ok: false, error: (res.data && res.data.error) || "Could not update display name." };
      }
      if (res.data.session) currentServerSession = res.data.session;
      return { ok: true, name: res.data.name };
    }

    var target = String(username || "").toLowerCase();
    var users = readUsers();
    for (var i = 0; i < users.length; i++) {
      if (users[i] && typeof users[i].username === "string" && users[i].username.toLowerCase() === target) {
        users[i].name = cleaned;
        writeUsers(users);
        return { ok: true, name: cleaned };
      }
    }
    return { ok: false, error: "Account not found." };
  }

  /* -----------------------------------------
     Server-mode history helpers (Neon PostgreSQL)
     ----------------------------------------- */
  async function fetchHistory() {
    if (!isServerMode()) return null;
    var res = await apiJson("/api/history", { method: "GET" });
    if (res.ok && res.data && Array.isArray(res.data.entries)) return res.data.entries;
    return [];
  }

  async function saveHistoryEntries(entries) {
    if (!isServerMode()) return null;
    var res = await apiJson("/api/history", {
      method: "POST",
      body: { entries: entries }
    });
    if (res.ok && res.data && Array.isArray(res.data.entries)) return res.data.entries;
    return [];
  }

  async function deleteHistoryEntry(id) {
    if (!isServerMode()) return false;
    var res = await apiJson("/api/history/" + encodeURIComponent(id), { method: "DELETE" });
    return res.ok;
  }

  async function clearHistoryAll() {
    if (!isServerMode()) return false;
    var res = await apiJson("/api/history", { method: "DELETE" });
    return res.ok;
  }

  async function fetchAdminUsers() {
    if (!isServerMode()) {
      return { ok: false, error: "Admin user directory requires the Neon PostgreSQL backend." };
    }
    var res = await apiJson("/api/admin/users", { method: "GET" });
    if (!res.ok || !res.data || !res.data.ok) {
      return { ok: false, error: (res.data && res.data.error) || "Admin access required." };
    }
    return res.data;
  }

  var api = {
    USERS_KEY: USERS_KEY,
    SESSION_KEY: SESSION_KEY,
    GENERIC_LOGIN_ERROR: GENERIC_LOGIN_ERROR,
    PBKDF2_ITERATIONS: PBKDF2_ITERATIONS,
    init: init,
    getMode: getMode,
    isServerMode: isServerMode,
    hasWebCrypto: hasWebCrypto,
    hashPassword: hashPassword,
    validateName: validateName,
    validateEmail: validateEmail,
    validateUsername: validateUsername,
    validatePassword: validatePassword,
    validateConfirmPassword: validateConfirmPassword,
    scorePassword: scorePassword,
    registerUser: registerUser,
    loginUser: loginUser,
    getActiveSession: getActiveSession,
    fetchActiveSession: fetchActiveSession,
    clearSession: clearSession,
    getUserProfile: getUserProfile,
    updateDisplayName: updateDisplayName,
    fetchHistory: fetchHistory,
    saveHistoryEntries: saveHistoryEntries,
    deleteHistoryEntry: deleteHistoryEntry,
    clearHistoryAll: clearHistoryAll,
    fetchAdminUsers: fetchAdminUsers
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.TextVibeAuth = api;
})(typeof window !== "undefined" ? window : globalThis);
