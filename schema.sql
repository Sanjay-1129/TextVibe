-- TextVibe PostgreSQL Schema (Neon compatible)
-- Tables are also auto-created automatically by server.js on startup.

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  email VARCHAR(254) NOT NULL UNIQUE,
  username VARCHAR(20) NOT NULL UNIQUE,
  password_salt VARCHAR(64) NOT NULL,
  password_hash VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash VARCHAR(64) PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  persistent BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS login_events (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  logged_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_agent VARCHAR(255)
);

CREATE INDEX IF NOT EXISTS idx_login_events_user_id ON login_events(user_id);
CREATE INDEX IF NOT EXISTS idx_login_events_time ON login_events(logged_in_at DESC);

CREATE TABLE IF NOT EXISTS analyses (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  emotion VARCHAR(32) NOT NULL,
  uncertain BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analyses_user_created ON analyses(user_id, created_at DESC);

-- Useful Neon SQL Editor queries to inspect user sign-ups & logins:
--
-- All registered users (safe columns, never hashes/salts):
-- SELECT id, name, username, email, created_at, last_login_at FROM users ORDER BY created_at DESC;
--
-- Recent login activity:
-- SELECT u.username, u.email, l.logged_in_at, l.user_agent
-- FROM login_events l JOIN users u ON u.id = l.user_id
-- ORDER BY l.logged_in_at DESC LIMIT 50;
--
-- User summary with login and analysis counts:
-- SELECT u.id, u.name, u.username, u.email, u.created_at, u.last_login_at,
--        (SELECT COUNT(*) FROM login_events l WHERE l.user_id = u.id) AS login_count,
--        (SELECT COUNT(*) FROM analyses a WHERE a.user_id = u.id) AS analysis_count
-- FROM users u ORDER BY u.created_at DESC;
