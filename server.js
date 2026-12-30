"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");
const { Pool } = require("pg");

// Load local .env file cleanly without extra dependencies (only sets unset vars)
const envPath = path.join(__dirname, ".env");
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

const PORT = Number(process.env.PORT) || 3000;
const DATABASE_URL = process.env.DATABASE_URL || "";
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const ADMIN_KEY = process.env.ADMIN_KEY || "";
const SESSION_COOKIE = "tv_session";
const PERSISTENT_DAYS = 30;
const SESSION_HOURS = 12;
const HISTORY_CAP = 200;
const VALID_EMOTIONS = new Set(["sadness", "joy", "love", "anger", "fear", "surprise"]);

const NAME_RE = /^[A-Za-z\u00C0-\u024F\s'-]+$/;
const LETTER_RE = /[A-Za-z\u00C0-\u024F]/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const PW_LETTER_RE = /[A-Za-z]/;
const PW_NUMBER_RE = /\d/;
const GENERIC_LOGIN_ERROR = "Incorrect username or password";

if (!DATABASE_URL) {
  console.warn("[TextVibe] WARNING: DATABASE_URL is not set. Database API routes will return 503 until configured.");
}

const isLocalDb = /localhost|127\.0\.0\.1/i.test(DATABASE_URL);
const pool = DATABASE_URL
  ? new Pool({
      connectionString: DATABASE_URL,
      ssl: isLocalDb ? false : { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    })
  : null;

async function initDb() {
  if (!pool) return;
  const schemaPath = path.join(__dirname, "schema.sql");
  const sql = fs.readFileSync(schemaPath, "utf8");
  await pool.query(sql);
  // Clean up expired sessions on startup
  await pool.query("DELETE FROM sessions WHERE expires_at < NOW()");
  console.log("[TextVibe] Connected to Neon PostgreSQL and verified schema.");
}

/* -----------------------------------------
   Crypto helpers (Node built-in scrypt + timingSafeEqual)
   ----------------------------------------- */
const DUMMY_SALT = "00112233445566778899aabbccddeeff";

function hashPassword(password, saltHex) {
  return new Promise((resolve, reject) => {
    const salt = saltHex || crypto.randomBytes(16).toString("hex");
    crypto.scrypt(String(password), salt, 64, { N: 16384, r: 8, p: 1 }, (err, derived) => {
      if (err) return reject(err);
      resolve({ salt, hash: derived.toString("hex") });
    });
  });
}

function timingSafeHexEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch (e) {
    return false;
  }
}

function hashToken(rawToken) {
  return crypto.createHash("sha256").update(String(rawToken)).digest("hex");
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie;
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch (e) {
        out[key] = val;
      }
    }
  }
  return out;
}

function isHttpsRequest(req) {
  return req.secure || String(req.headers["x-forwarded-proto"] || "").toLowerCase().includes("https");
}

function setSessionCookie(req, res, rawToken, persistent) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(rawToken)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax"
  ];
  if (persistent) {
    parts.push(`Max-Age=${PERSISTENT_DAYS * 24 * 60 * 60}`);
  }
  if (isHttpsRequest(req) || process.env.NODE_ENV === "production") {
    parts.push("Secure");
  }
  res.setHeader("Set-Cookie", parts.join("; "));
}

function clearSessionCookie(req, res) {
  const parts = [
    `${SESSION_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0"
  ];
  if (isHttpsRequest(req) || process.env.NODE_ENV === "production") {
    parts.push("Secure");
  }
  res.setHeader("Set-Cookie", parts.join("; "));
}

/* -----------------------------------------
   Validation helpers (mirrors auth.js)
   ----------------------------------------- */
function validateName(value) {
  const v = String(value || "").trim();
  if (!v) return "Full name is required.";
  if (v.length < 2) return "Full name must be at least 2 characters.";
  if (v.length > 60) return "Full name must be 60 characters or fewer.";
  if (!NAME_RE.test(v) || !LETTER_RE.test(v)) return "Use only letters, spaces, hyphens, and apostrophes.";
  return "";
}

function validateEmail(value) {
  const v = String(value || "").trim();
  if (!v) return "Email address is required.";
  if (v.length > 254 || v.includes("..") || !EMAIL_RE.test(v)) return "Enter a valid email address.";
  return "";
}

function validateUsername(value) {
  const v = String(value || "");
  if (!v) return "Username is required.";
  if (/\s/.test(v)) return "Username cannot contain spaces.";
  if (v.length < 3) return "Username must be at least 3 characters.";
  if (v.length > 20) return "Username must be 20 characters or fewer.";
  if (!USERNAME_RE.test(v)) return "Use only letters, numbers, and underscores.";
  return "";
}

function validatePassword(value) {
  const v = String(value || "");
  if (!v) return "Password is required.";
  if (v.length < 8) return "Password must be at least 8 characters.";
  if (!PW_LETTER_RE.test(v)) return "Password must include at least one letter.";
  if (!PW_NUMBER_RE.test(v)) return "Password must include at least one number.";
  return "";
}

function isAdminUser(user) {
  return Boolean(ADMIN_EMAIL && user && typeof user.email === "string" && user.email.toLowerCase() === ADMIN_EMAIL);
}

function publicSession(user, sessionRow) {
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    email: user.email,
    createdAt: user.created_at,
    lastLoginAt: user.last_login_at,
    loginAt: sessionRow ? sessionRow.created_at : new Date().toISOString(),
    storage: sessionRow && sessionRow.persistent ? "local" : "session",
    isAdmin: isAdminUser(user),
    backend: "postgres"
  };
}

async function getSessionFromRequest(req) {
  if (!pool) return null;
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE];
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.email, u.username, u.created_at, u.last_login_at,
            s.token_hash, s.persistent, s.created_at AS session_created_at, s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > NOW()
     LIMIT 1`,
    [tokenHash]
  );
  if (!rows.length) return null;
  const r = rows[0];
  return {
    user: {
      id: r.id,
      name: r.name,
      email: r.email,
      username: r.username,
      created_at: r.created_at,
      last_login_at: r.last_login_at
    },
    session: {
      token_hash: r.token_hash,
      persistent: r.persistent,
      created_at: r.session_created_at,
      expires_at: r.expires_at
    }
  };
}

async function createSession(req, res, userId, persistent) {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(rawToken);
  const ttlMs = persistent
    ? PERSISTENT_DAYS * 24 * 60 * 60 * 1000
    : SESSION_HOURS * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs);
  const userAgent = String(req.headers["user-agent"] || "").slice(0, 255);

  await pool.query("DELETE FROM sessions WHERE expires_at < NOW()");
  const { rows } = await pool.query(
    `INSERT INTO sessions (token_hash, user_id, persistent, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING created_at, persistent, expires_at`,
    [tokenHash, userId, Boolean(persistent), expiresAt]
  );
  await pool.query("UPDATE users SET last_login_at = NOW() WHERE id = $1", [userId]);
  await pool.query("INSERT INTO login_events (user_id, user_agent) VALUES ($1, $2)", [userId, userAgent]);

  setSessionCookie(req, res, rawToken, Boolean(persistent));
  return rows[0];
}

function requireDb(req, res, next) {
  if (!pool) {
    return res.status(503).json({ ok: false, error: "Database is not configured. Set DATABASE_URL in server environment." });
  }
  next();
}

async function requireAuth(req, res, next) {
  try {
    const auth = await getSessionFromRequest(req);
    if (!auth) {
      return res.status(401).json({ ok: false, error: "Authentication required." });
    }
    req.auth = auth;
    next();
  } catch (err) {
    next(err);
  }
}

/* -----------------------------------------
   Express app & security headers
   ----------------------------------------- */
const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(express.json({ limit: "256kb" }));

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});

/* -----------------------------------------
   Health endpoint
   ----------------------------------------- */
app.get("/api/health", async (req, res) => {
  if (!pool) {
    return res.json({ ok: true, db: false, backend: "none" });
  }
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true, db: true, backend: "postgres" });
  } catch (err) {
    console.error("[TextVibe] Health check DB error:", err.message);
    res.status(503).json({ ok: false, db: false, error: "Database connection failed." });
  }
});

/* -----------------------------------------
   Authentication endpoints
   ----------------------------------------- */
app.post("/api/auth/register", requireDb, async (req, res, next) => {
  try {
    const body = req.body || {};
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const username = String(body.username || "");
    const password = String(body.password || "");
    const confirmPassword = String(body.confirmPassword || "");

    const errors = {
      name: validateName(name),
      email: validateEmail(email),
      username: validateUsername(username),
      password: validatePassword(password),
      confirmPassword: confirmPassword === password ? "" : "Passwords do not match."
    };
    if (errors.name || errors.email || errors.username || errors.password || errors.confirmPassword) {
      return res.status(400).json({ ok: false, errors });
    }

    const dupEmail = await pool.query("SELECT 1 FROM users WHERE LOWER(email) = $1 LIMIT 1", [email]);
    if (dupEmail.rows.length) {
      errors.email = "An account with this email already exists.";
    }
    const dupUser = await pool.query("SELECT 1 FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1", [username]);
    if (dupUser.rows.length) {
      errors.username = "This username is already taken.";
    }
    if (errors.email || errors.username) {
      return res.status(409).json({ ok: false, errors });
    }

    const { salt, hash } = await hashPassword(password);
    const { rows } = await pool.query(
      `INSERT INTO users (name, email, username, password_salt, password_hash, last_login_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       RETURNING id, name, email, username, created_at, last_login_at`,
      [name, email, username, salt, hash]
    );
    const user = rows[0];
    const sessionRow = await createSession(req, res, user.id, true);
    res.status(201).json({ ok: true, session: publicSession(user, sessionRow) });
  } catch (err) {
    if (err && err.code === "23505") {
      return res.status(409).json({ ok: false, errors: { username: "Email or username already exists." } });
    }
    next(err);
  }
});

app.post("/api/auth/login", requireDb, async (req, res, next) => {
  try {
    const body = req.body || {};
    const identifier = String(body.identifier || "").trim().toLowerCase();
    const password = String(body.password || "");
    const staySignedIn = Boolean(body.staySignedIn);

    if (!identifier || !password) {
      return res.status(401).json({ ok: false, error: GENERIC_LOGIN_ERROR });
    }

    const { rows } = await pool.query(
      `SELECT id, name, email, username, password_salt, password_hash, created_at, last_login_at
       FROM users
       WHERE LOWER(username) = $1 OR LOWER(email) = $1
       LIMIT 1`,
      [identifier]
    );

    if (!rows.length) {
      // Constant-effort dummy hash check
      await hashPassword(password, DUMMY_SALT);
      return res.status(401).json({ ok: false, error: GENERIC_LOGIN_ERROR });
    }

    const user = rows[0];
    const attempt = await hashPassword(password, user.password_salt);
    if (!timingSafeHexEqual(attempt.hash, user.password_hash)) {
      return res.status(401).json({ ok: false, error: GENERIC_LOGIN_ERROR });
    }

    const sessionRow = await createSession(req, res, user.id, staySignedIn);
    user.last_login_at = sessionRow.created_at;
    res.json({ ok: true, session: publicSession(user, sessionRow) });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/logout", async (req, res, next) => {
  try {
    if (pool) {
      const cookies = parseCookies(req);
      const rawToken = cookies[SESSION_COOKIE];
      if (rawToken) {
        await pool.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(rawToken)]);
      }
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.get("/api/auth/me", requireDb, async (req, res, next) => {
  try {
    const auth = await getSessionFromRequest(req);
    if (!auth) {
      return res.json({ ok: true, session: null });
    }
    res.json({ ok: true, session: publicSession(auth.user, auth.session) });
  } catch (err) {
    next(err);
  }
});

app.patch("/api/auth/profile", requireDb, requireAuth, async (req, res, next) => {
  try {
    const name = String((req.body || {}).name || "").trim();
    const err = validateName(name);
    if (err) {
      return res.status(400).json({ ok: false, error: err });
    }
    const { rows } = await pool.query(
      `UPDATE users SET name = $1 WHERE id = $2
       RETURNING id, name, email, username, created_at, last_login_at`,
      [name, req.auth.user.id]
    );
    res.json({ ok: true, name: rows[0].name, session: publicSession(rows[0], req.auth.session) });
  } catch (err) {
    next(err);
  }
});

/* -----------------------------------------
   History / Journal endpoints
   ----------------------------------------- */
app.get("/api/history", requireDb, requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, text, emotion, uncertain, created_at AS t
       FROM analyses
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT $2`,
      [req.auth.user.id, HISTORY_CAP]
    );
    res.json({ ok: true, entries: rows });
  } catch (err) {
    next(err);
  }
});

app.post("/api/history", requireDb, requireAuth, async (req, res, next) => {
  try {
    const raw = Array.isArray((req.body || {}).entries) ? req.body.entries : [req.body || {}];
    const clean = [];
    for (const item of raw.slice(0, 50)) {
      const text = String(item.text || "").trim().slice(0, 2000);
      const emotion = String(item.emotion || "").trim().toLowerCase();
      if (!text || !VALID_EMOTIONS.has(emotion)) continue;
      clean.push({
        text,
        emotion,
        uncertain: Boolean(item.uncertain)
      });
    }
    if (!clean.length) {
      return res.status(400).json({ ok: false, error: "No valid entries provided." });
    }

    const inserted = [];
    for (const entry of clean.reverse()) {
      const { rows } = await pool.query(
        `INSERT INTO analyses (user_id, text, emotion, uncertain)
         VALUES ($1, $2, $3, $4)
         RETURNING id, text, emotion, uncertain, created_at AS t`,
        [req.auth.user.id, entry.text, entry.emotion, entry.uncertain]
      );
      inserted.unshift(rows[0]);
    }

    // Enforce per-user HISTORY_CAP
    await pool.query(
      `DELETE FROM analyses
       WHERE user_id = $1
         AND id NOT IN (
           SELECT id FROM analyses
           WHERE user_id = $1
           ORDER BY created_at DESC, id DESC
           LIMIT $2
         )`,
      [req.auth.user.id, HISTORY_CAP]
    );

    res.status(201).json({ ok: true, entries: inserted });
  } catch (err) {
    next(err);
  }
});

app.delete("/api/history/:id", requireDb, requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ ok: false, error: "Invalid entry id." });
    }
    await pool.query("DELETE FROM analyses WHERE id = $1 AND user_id = $2", [id, req.auth.user.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.delete("/api/history", requireDb, requireAuth, async (req, res, next) => {
  try {
    await pool.query("DELETE FROM analyses WHERE user_id = $1", [req.auth.user.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* -----------------------------------------
   Protected Admin endpoint (inspect sign-ups & logins)
   Allowed ONLY via X-Admin-Key matching ADMIN_KEY OR signed-in ADMIN_EMAIL.
   Never returns password salts or hashes.
   ----------------------------------------- */
app.get("/api/admin/users", requireDb, async (req, res, next) => {
  try {
    const headerKey = String(req.headers["x-admin-key"] || "");
    const keyValid = Boolean(
      ADMIN_KEY &&
      headerKey.length === ADMIN_KEY.length &&
      crypto.timingSafeEqual(Buffer.from(headerKey), Buffer.from(ADMIN_KEY))
    );

    let sessionAdmin = false;
    if (!keyValid) {
      const auth = await getSessionFromRequest(req);
      sessionAdmin = Boolean(auth && isAdminUser(auth.user));
    }

    if (!keyValid && !sessionAdmin) {
      return res.status(403).json({ ok: false, error: "Admin access required." });
    }

    const usersRes = await pool.query(
      `SELECT u.id, u.name, u.username, u.email, u.created_at, u.last_login_at,
              (SELECT COUNT(*)::int FROM login_events l WHERE l.user_id = u.id) AS login_count,
              (SELECT COUNT(*)::int FROM analyses a WHERE a.user_id = u.id) AS analysis_count
       FROM users u
       ORDER BY u.created_at DESC
       LIMIT 200`
    );

    const eventsRes = await pool.query(
      `SELECT u.username, u.email, l.logged_in_at, l.user_agent
       FROM login_events l
       JOIN users u ON u.id = l.user_id
       ORDER BY l.logged_in_at DESC
       LIMIT 50`
    );

    res.json({
      ok: true,
      totalUsers: usersRes.rows.length,
      users: usersRes.rows,
      recentLogins: eventsRes.rows
    });
  } catch (err) {
    next(err);
  }
});

/* -----------------------------------------
   Allowlisted static frontend files only
   (blocks server.js, .env, schema.sql, package.json, train.py, etc.)
   ----------------------------------------- */
const PUBLIC_FILES = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/app.js", "app.js"],
  ["/auth.js", "auth.js"],
  ["/engine.js", "engine.js"],
  ["/model.js", "model.js"],
  ["/metrics.js", "metrics.js"]
]);

app.get(Array.from(PUBLIC_FILES.keys()), (req, res) => {
  const file = PUBLIC_FILES.get(req.path);
  res.sendFile(path.join(__dirname, file));
});

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ ok: false, error: "Endpoint not found." });
  }
  res.status(404).send("Not found");
});

app.use((err, req, res, next) => {
  console.error("[TextVibe] Server error:", err);
  if (res.headersSent) return next(err);
  res.status(500).json({ ok: false, error: "Internal server error." });
});

initDb()
  .catch((err) => {
    console.error("[TextVibe] Database initialization failed:", err.message);
  })
  .finally(() => {
    app.listen(PORT, () => {
      console.log(`[TextVibe] Server listening on port ${PORT}`);
    });
  });
