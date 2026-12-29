/* Client-side authentication module (demo/local use only).
   Hashes passwords using Web Crypto PBKDF2-SHA-256 (100,000 iterations,
   random 16-byte salt per user). Sessions store only { username, loginAt }. */
(function (root) {
  "use strict";

  var USERS_KEY = "emo_users_v1";
  var SESSION_KEY = "emo_session_v1";
  var PBKDF2_ITERATIONS = 100000;
  var SALT_BYTES = 16;
  var DERIVED_BITS = 256;
  var GENERIC_LOGIN_ERROR = "Incorrect username or password";

  // Precomputed dummy salt for constant-effort verification when a user does not exist
  var DUMMY_SALT_HEX = "00112233445566778899aabbccddeeff";

  var NAME_RE = /^[A-Za-z\u00C0-\u024F\s'-]+$/;
  var LETTER_RE = /[A-Za-z\u00C0-\u024F]/;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
  var PW_LETTER_RE = /[A-Za-z]/;
  var PW_NUMBER_RE = /\d/;

  function hasWebCrypto() {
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

  // Constant-time string comparison to avoid timing leaks on hash checks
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
    if (!hasWebCrypto()) {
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

  function saveSession(username, persist) {
    var loginAt = new Date().toISOString();
    var payload = JSON.stringify({
      username: username,
      loginAt: loginAt
    });
    // Ensure only one storage holds the active session
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
    if (persist) {
      localStorage.setItem(SESSION_KEY, payload);
    } else {
      sessionStorage.setItem(SESSION_KEY, payload);
    }
    return loginAt;
  }

  function clearSession() {
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
  }

  function getActiveSession() {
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
        clearSession();
        return null;
      }
      var user = findUserByUsername(session.username);
      if (!user) {
        clearSession();
        return null;
      }
      return {
        username: user.username,
        name: user.name,
        email: user.email,
        loginAt: session.loginAt,
        storage: storageType
      };
    } catch (e) {
      clearSession();
      return null;
    }
  }

  // Field validators — return empty string when valid, or an error message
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
    if (checkUnique && findUserByEmail(v)) {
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
    if (checkUnique && findUserByUsername(v)) {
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

    // Keep unmet baseline requirements below "Good"
    if (!reqs.length || !reqs.letter || !reqs.number) {
      return { level: v.length >= 6 ? 2 : 1, label: v.length >= 6 ? "Fair" : "Weak", reqs: reqs };
    }
    if (score >= 5) return { level: 4, label: "Strong", reqs: reqs };
    if (score >= 3) return { level: 3, label: "Good", reqs: reqs };
    return { level: 2, label: "Fair", reqs: reqs };
  }

  async function registerUser(fields) {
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
    // Persist new account's session in localStorage until they explicitly log out
    var loginAt = saveSession(newUser.username, true);
    return {
      ok: true,
      session: {
        username: newUser.username,
        name: newUser.name,
        email: newUser.email,
        loginAt: loginAt,
        storage: "local"
      }
    };
  }

  async function loginUser(identifier, password, staySignedIn) {
    var id = String(identifier || "").trim();
    var pw = String(password || "");
    if (!id || !pw) {
      return { ok: false, error: GENERIC_LOGIN_ERROR };
    }

    var user = findUserByIdentifier(id);
    if (!user || !user.salt || !user.hash) {
      // Run a dummy derivation so failure timing mirrors a real password check
      await hashPassword(pw, DUMMY_SALT_HEX);
      return { ok: false, error: GENERIC_LOGIN_ERROR };
    }

    var attempt = await hashPassword(pw, user.salt);
    if (!timingSafeEqual(attempt.hash, user.hash)) {
      return { ok: false, error: GENERIC_LOGIN_ERROR };
    }

    var loginAt = saveSession(user.username, Boolean(staySignedIn));
    return {
      ok: true,
      session: {
        username: user.username,
        name: user.name,
        email: user.email,
        loginAt: loginAt,
        storage: staySignedIn ? "local" : "session"
      }
    };
  }

  // Returns safe public profile fields (never exposes salt or hash)
  function getUserProfile(username) {
    var user = findUserByUsername(username);
    if (!user) return null;
    return {
      name: user.name,
      email: user.email,
      username: user.username,
      createdAt: user.createdAt || null
    };
  }

  function updateDisplayName(username, newName) {
    var cleaned = String(newName || "").trim();
    var err = validateName(cleaned);
    if (err) return { ok: false, error: err };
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

  var api = {
    USERS_KEY: USERS_KEY,
    SESSION_KEY: SESSION_KEY,
    GENERIC_LOGIN_ERROR: GENERIC_LOGIN_ERROR,
    PBKDF2_ITERATIONS: PBKDF2_ITERATIONS,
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
    clearSession: clearSession,
    getUserProfile: getUserProfile,
    updateDisplayName: updateDisplayName
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.TextVibeAuth = api;
})(typeof window !== "undefined" ? window : globalThis);
