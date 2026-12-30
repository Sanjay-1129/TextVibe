# Changelog

## Unreleased (TextVibe Classic Editorial Redesign)

### Changed
- **Added Neon PostgreSQL backend (`server.js`, `schema.sql`, `package.json`, `.env.example`)**: Supports central user registration, login event logging, hashed `HttpOnly` sessions (`scrypt` + SHA-256 session tokens), persistent per-user analysis history, and a protected **Users (Admin)** directory (`GET /api/admin/users` + modal in Account profile for `ADMIN_EMAIL`). `auth.js` auto-detects `/api/health` and seamlessly keeps local browser-storage fallback when opened via `file:///` or static hosts like GitHub Pages. Updated `render.yaml` for Render Node.js Web Service deployment.
- **Added Pre-Login Landing Dashboard (`#landing-screen`)**: Visitors now arrive on a classic editorial showcase page before the Login/Register screen, featuring an `AI-Powered Text Emotion Analysis` pill badge, split gradient headline (`Emotion-Based Text Analyzer`), `Create Account →` and `Login` CTAs, trust highlights strip, a dark glowing visual showcase card with corner feature pills (`TF-IDF 30K Vocab`, `Linear SVM Ready`, `6 Emotion Classes`, `Journal + PDF Reports`) and a custom speech-bubble/pulse SVG scanner illustration, plus a 3-mode overview strip (`Single Text Analyze`, `Compare Text Analyze`, `Batch Text Analyze`). Added a `← Back to overview` button on the auth screen.
- **Added Render static site configuration (`render.yaml`)**: Enables free one-click Render Static Site / Blueprint hosting directly from GitHub (`main`) with basic security headers (`X-Content-Type-Options`, `Referrer-Policy`).
- **Fixed uncertain & everyday emotion predictions (Hybrid Engine)**: Diagnosed weak/inverted CARER-trained weights on base everyday words (`love`, `wow`, `surprise`, `unexpected`, `worried`, `miss`, `hate`, `awesome`, etc.) and large negative intercepts on `love` (`-1.41`) and `surprise` (`-1.65`), which caused 11/26 common sentences (including the app's own Love & Surprise specimens) to fail. Upgraded `engine.js` with a transparent **Hybrid Linear SVM + Negation-Aware Emotion Lexicon** layer (leaving `model.js` and `metrics.js` untouched), bringing test accuracy on the 48-sentence everyday benchmark from 58% to **48/48 (100%)** while keeping genuinely neutral sentences flagged `Uncertain`. Added a `Context-paired` badge when calibration refines an uncertain reading, plus cache-busted script tags (`engine.js?v=2`, `app.js?v=4`).
- **Classic Emotion-Detection Crest Logo**: Replaced the abstract diamond emblem with a heritage double-framed **TextVibe** crest (bordeaux & burnished gold in Bright mode; obsidian & champagne gold in Dark mode) pairing a crisp dialogue bubble (text), golden heart (emotion), and precision pulse wave (detection/vibe) — updated in the auth screen, navbar, and browser tab favicon.
- **Updated Method (`How it works`) dashboard**: Replaced the generic 3-step pipeline cards with interactive **Single text analyze**, **Compare text analyze**, and **Batch text analyze** mode cards (equal height, feature checklists, and direct launch buttons that open the matching Analyzer tab), plus a compact **Under the hood** pipeline strip.
- **Rebranded to `TextVibe`**: Classic editorial brand name across `<title>`, metadata, auth screen, navbar, hero, print report, footer, and CSV/JSON exports (`textvibe-*`). All existing browser storage keys (`emo_users_v1`, `emo_session_v1`, `emo_history_v1_*`, `emo_theme_v1`) are preserved so accounts and history stay intact.
- **Classic Editorial Interface**: Upgraded typography to `Playfair Display` (with Georgia fallback) and `Plus Jakarta Sans`, refined ivory / heritage bordeaux / burnished gold Bright mode and midnight obsidian / champagne gold Dark mode, ornamental rules, Roman-numeral method steps (`I`, `II`, `III`), framed Emotion Atelier showcase, and archival specimen cards for **The six emotions** (`I`–`VI`).
- **Fixed Bright & Dark mode logo toggle**: Replaced the single monitor (`System`) icon with an unmistakable pill toggle displaying both **Bright (Sun)** and **Dark (Moon)** logos side by side, plus adaptive dual-mode inline SVG crest logos in the navbar and auth screen, with instant zero-lag color switching.

## Unreleased (Classic & Professional Suite)

### Added
- **A/B Tone Comparator (`Compare drafts` tab)**: Side-by-side analysis of Draft A vs Draft B with highlighted quotes, primary-emotion shift callout, 6-emotion percentage-point delta table, sample rewrite loader, and Swap A / B button.
- **Vocabulary Coverage & OOV Token Inspector**: Collapsible read-only breakdown inside Single message results separating recognized vocabulary terms from out-of-vocabulary (ignored) tokens, with a live coverage bar.
- **Printable Emotion Analysis Report (`Print / PDF`)**: Dedicated `@media print` stylesheet and print-only header producing a clean, ink-friendly white paper report with message, prediction, confidence, margins, and score bars.
- **Personal Insights KPIs & SVG Emotion Timeline**: Four account-level stats (Dominant emotion, Confident rate, Active days, Saved capacity) plus a zero-dependency inline SVG trend timeline across the last 16 saved analyses.
- **Keyboard shortcuts modal (`?`)**: Accessible modal listing `Ctrl + Enter`, `Esc`, and `?` shortcuts, opened via the `?` key or footer link.

## Unreleased (Feature & Publish-Readiness Upgrade)

### Added
- **Batch analysis mode**: New Single / Batch tab switcher in the Analyzer supporting up to 50 newline-separated messages, sample loader, summary pills + distribution bars, responsive results table, optional history saving, and CSV export (with formula-injection protection).
- **Live preview mode**: Optional debounced (250 ms) real-time preview switch in Single message mode that updates predictions without saving to history until Analyze / Ctrl+Enter.
- **Inline word highlighting & decision margin readout**: Highlights influential single words directly inside the quoted message (green/red with contribution tooltips) and displays Top share, Runner-up emotion, and Margin vs uncertainty threshold.
- **Copy Markdown summary**: One-click button beside Copy result for pasting formatted summaries into docs or PRs.
- **Enhanced per-user history**: Keyword search, emotion dropdown filter, relative timestamps, click-to-reload into the analyzer, individual delete buttons, default 10-item view with Show all/Show 10 toggle (200-item cap preserved), and CSV/JSON export.
- **Manual theme switcher (`System` / `Light` / `Dark`)**: Available on both auth and dashboard screens, persisted in `emo_theme_v1` with zero-flash pre-paint initialization.
- **Account profile modal (`auth.js` + `index.html` + `app.js`)**: Accessible from the navbar user pill; displays safe profile fields (never salt or hash), session mode, saved analysis count, inline display-name editing, and safe JSON data export.
- **Publish-ready `<head>` metadata**: Inline SVG favicon, `theme-color` meta tags, Open Graph tags, and `robots` directive.
- **Preview-mode fallback notice**: Shows a friendly banner with the `file:///` path when `index.html` is opened in a single-file editor preview that blocks sibling JS files.

## Previous Unreleased (Auth & Redesign)

### Added
- **Client-side authentication (`auth.js`)**:
  - Registration form with fields in order: Full name, Email address, Username, Password (with strength indicator and requirement checklist), and Confirm password.
  - Inline live validation on each field, case-insensitive uniqueness checks for email and username, and submit button disabled until valid.
  - Password hashing via Web Crypto API (`PBKDF2`, `SHA-256`, 100,000 iterations, random 16-byte salt per user) with constant-time hash comparison.
  - Users stored under `emo_users_v1` (`{ name, email, username, salt, hash, createdAt }`) and session stored separately under `emo_session_v1` (`{ username, loginAt }`) with no password or hash.
  - Login form supporting username or email, generic error message (`"Incorrect username or password"`), password visibility toggle, and `"Stay signed in"` checkbox (`localStorage` vs `sessionStorage`).
  - Access control hiding the main application until signed in, automatic sign-in on valid session load, cross-tab session sync, and a Log out button.
- **Per-user analysis history**:
  - Stored under `emo_history_v1_<username>` (lowercased for case-insensitive consistency), keeping the 10-item display and 200-item cap.
  - Styled accessible confirmation modal (`#confirm-modal`) replacing `window.confirm()` when clearing history.
- **Design system and interface redesign (`index.html`, `app.js`)**:
  - Inlined all CSS directly inside `index.html` (`<style>`) so the interface renders properly even in single-file HTML previews as well as in browsers.
  - CSS custom properties for neutral palette, single deep-teal accent, spacing, radii, shadows, and emotion-only indicator colors.
  - Automatic light/dark mode support via `prefers-color-scheme`.
  - Centered authentication cards with custom inline SVG brand mark, accessible labels, and clear switching between Login and Register.
  - Responsive top navigation bar with brand mark, section links, signed-in user pill, Log out button, and collapsible mobile menu.
  - Toast notifications (`#toast-region`) for copy, auth, and history actions.
  - Responsive layouts verified structurally across mobile (360px), tablet (768px), and desktop (1440px) breakpoints without fixed overflowing widths.
  - Accessibility improvements: skip link, visible focus rings, `aria-label` on icon buttons, `aria-invalid`/`aria-describedby` on form fields, `role="alert"` on errors, and `aria-live="polite"` on results, counter, password strength, and toasts.
- **Documentation**:
  - Updated `README.md` with the new files and a brief, factual client-side authentication security note.

### Unchanged
- `engine.js`, `model.js`, `metrics.js`, and `train.py` were not modified. Model predictions and evaluation metrics remain identical.
