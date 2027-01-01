# 🚀 Aerun Forum Engine

> **A modern, lightweight, and highly customizable self-hosted forum engine built for text-based roleplay games (FRPG) and niche communities.**

[![Stack](https://img.shields.io/badge/Stack-Go%201.27%20%7C%20PocketBase%20%7C%20React%2019-blue)](#tech-stack)
[![License](https://img.shields.io/badge/License-MIT-green)](#license)

---

## 💡 The Story & Why Aerun Exists

I have been an active participant and administrator in text-based roleplay communities (FRPG) since 2009. For over a decade, thousands of roleplay forums have been forced to rely on outdated legacy engines like MyBB or hosted services like RusFF. 

When looking at modern alternatives like Discourse, NodeBB, or Flarum, a major issue arises: **they no longer feel like classic forums.** Out of the box, they look like endless social media feeds or comment streams rather than structured, category-driven discussion spaces. Restoring a familiar, structured forum experience requires installing yet another layer of complex plugins.

On the other hand, sticking with legacy engines leads to severe bottlenecks:
* 📉 **Severe performance degradation:** To get basic roleplay features, owners inject dozens of third-party JavaScript scripts that cause lag and mobile crashes.
* 💸 **Subscription traps & paywalls:** Script developers demand recurring fees for essential features processed on external servers.
* 📢 **Intrusive advertising:** Hosted solutions force forums to pay ransom fees just to remove banner ads.

**Aerun was created to combine the best of both worlds.** 

It keeps the **familiar, structured, category-driven forum experience** that communities love, while powering it with a modern, high-performance tech stack (**Go + PocketBase + React**). Aerun provides all essential roleplay tools — masks, dice, granular access controls, custom design sandboxes, and economy features — **native out of the box, zero ad-monetization, and zero third-party performance penalties.**

---

## ⚖️ Why Aerun? (Comparison)

| Feature / Metric | Legacy Engines (MyBB / RusFF) | Modern Alternatives (NodeBB / Discourse / Flarum) | 🚀 **Aerun** |
| :--- | :--- | :--- | :--- |
| **UX & Layout** | Classic Forum Structure | Feed / Chat-like UX (Requires plugins for classic layout) | **Classic Forum Structure Native** |
| **Resource Footprint**| Low, but bloated by JS | High (Node.js/Ruby + MongoDB/Redis) | **Ultra-Low** (Go + Single SQLite binary) |
| **RPG Mechanics** | Third-party JS scripts | Non-existent / Custom plugins required | **Native** (Masks, Dice, Economy in core) |
| **Theme Customization**| Fragile CSS overrides | Complex template systems | **Theme Sandbox** (Isolated Storybook-like preview) |
| **Deployment** | Legacy PHP hosting | Heavy container setups | **Single Executable** (Go + SQLite; one-click CLI installer planned, see Roadmap) |
| **Monetization** | Intrusive ads / Ransom fees | Varies | **100% Free & Open Source (MIT)** |

## ✨ Key Features

### 🎭 Roleplay & Social Mechanics
* **Character Masks:** Post seamlessly under multiple character personas with custom names, avatars, signatures, and statuses.
* **Built-in RPG Dice System:** Support for `d4` through `d100` rolls, including master/GM-only hidden dice rolls.
* **Rich BBCode & Media:** Advanced formatting, quotes, spoilers, tabbed/column layouts, color/font overrides, custom HTML/CSS blocks, and media embeds.
* **Hidden Content:** Restrict content visibility by specific user, minimum post count, or moderator role.
* **Reputation & Notifications:** Upvote/downvote system with private or public logs, instant in-app alerts, and customizable email templates.

### 🎨 Design & Customization (The Theme Sandbox)
* **Theme Sandbox / Storybook:** A dedicated isolated environment for theme developers. Preview custom CSS/JS designs across all components, accessibility states, and screen sizes without affecting live users.
* **Themeable DOM & Open Styling API:** Stable, semantic markup that doesn't break when updating engine versions.
* **Built-in Modes:** Light, Dark, Neutral, and custom admin-created themes.

### 🛡️ Granular Permissions & Security
* **Multi-Tiered Access Control:** Differentiated global, category-level, and topic-level permissions.
* **Server-Side Enforcement:** Every action (editing, deleting, viewing) is validated strictly on the server — not just hidden in the frontend UI.
* **Audit Logs & Moderation:** Full action history for administrators, soft-deletes with restore capabilities, registration pre-moderation, and maintenance mode.

---

## 🔮 Roadmap & Planned Features

* [ ] **Expanded Internationalization (i18n):** Community-driven translation support for additional languages beyond EN/RU.
* [ ] **Activity Analytics Dashboard:** Track post counts per category, user, and timeframe to automate weekly/monthly activity awards.
* [ ] **CLI Tool (`aerun-cli`):** One-click terminal installation, automated SQLite migrations, backups, and zero-downtime updates (`aerun update`).
* [ ] **In-Game Forum Economy:** Currency, banking system, automated rewards, badges, and an item shop.
* [ ] **Web Push Notifications:** Standalone PWA & browser notifications decoupled from third-party services.
* [ ] **Group Direct Messages:** Private multi-user group conversations.

---

## 🛠️ Tech Stack

### Frontend
* **Core:** React 19, React Router, Vite
* **UI & Styling:** React Bootstrap, Framer Motion (Animations), Lucide Icons
* **Integration:** PocketBase JavaScript SDK
* **Localization:** Native English & Russian interface with an extensible i18n architecture for future language additions

### Backend & Data
* **Engine:** Go 1.27
* **Database & BaaS:** PocketBase (SQLite core)
* **Communication:** SMTP mail queue, Server-Sent Events (Real-time updates with polling fallback)

---

## ⚙️ Getting Started (Local Development)

This guide assumes no prior experience with the project: every tool is installed from scratch, every command is given verbatim, and every step says what you should see on screen when it worked.

You will run **two servers at the same time** — the backend (Go, port 8090) and the frontend (Vite, port 5173). The backend runs detached in the background (its terminal is free once it starts; its logs go to files), so you only need one terminal window for the frontend.

### Prerequisites

| Tool | Minimum version | Where to get it |
| :--- | :--- | :--- |
| **Git** | any recent version | [git-scm.com/downloads](https://git-scm.com/downloads) — on Windows install **Git for Windows** (it also gives you Git Bash); on macOS `xcode-select --install` or `brew install git`; on Linux use your package manager, e.g. `sudo apt install git` (Debian/Ubuntu) |
| **Node.js** | 20.19+ or 22.12+ (Node 24 also works) | [nodejs.org](https://nodejs.org/) — download the **LTS** installer for your OS; it includes npm |
| **Go** | 1.27+ | [go.dev/dl](https://go.dev/dl/) — Windows: the `.msi` installer; macOS: the `.pkg` installer (or `brew install go`); Linux: download the tarball and follow the install steps on that page (`tar -C /usr/local -xzf go*.tar.gz`, then add `/usr/local/go/bin` to your `PATH`) |

PocketBase is compiled into the Go backend; it does not need to be installed separately. A clean local launch also works without an `.env` file or any secrets.

**Check that everything is installed** — open a terminal and run:

```bash
git --version
node --version
npm --version
go version
```

You should see a version number for each, e.g. `go version go1.27.4 linux/amd64`. If `go version` answers `command not found` (or `'go' is not recognized`), Go is installed but its folder is not in your `PATH`: close and reopen the terminal first (installers update `PATH` only for new terminals); if it still fails, add Go's `bin` folder to `PATH` manually (on the go.dev download page, see "Test your installation" / the `PATH` step for your OS) and check again.

**How to open a terminal:** Windows — Windows Terminal, PowerShell, or Git Bash; macOS — Terminal (or iTerm); Linux — your terminal app (e.g. GNOME Terminal, Konsole). The commands below are the same on every OS; on Windows use PowerShell or Git Bash.

### Quick Start

1. **Clone the repository and install the frontend dependencies:**

   ```bash
   git clone https://github.com/SiJunma/aerun.git
   cd aerun
   npm ci
   ```

   Success looks like: `added 356 packages in ...s` and no `ERR!` lines. This downloads the frontend packages (takes well under a minute on a normal connection) and creates the `node_modules/` folder. You only need to run `npm ci` once per fresh clone (and again after pulling updates that change `package-lock.json`).

2. **Start the backend** (same command on Windows, macOS and Linux):

   ```bash
   npm run dev:backend
   ```

   The command builds the backend, starts it detached in the background, and waits until it answers the health check. If an old backend is still running, it is stopped first. The backend logs go to `backend/.local-run/stdout.log` and `stderr.log`.

   > **First launch takes a few minutes.** The first build downloads the backend dependencies (PocketBase, SQLite, …) and compiles them — on the first run you will see `go: downloading ...` lines, then the server starts. Later launches reuse the cache and take about 15 seconds. Do not interrupt it while it downloads/compiles.

   The server is ready when you see a line like:

   ```
   Healthy (try 4/30): env=local
   Backend ready: http://127.0.0.1:8090/api/aerun/health
   ```

   Check it in a browser or with curl: `http://127.0.0.1:8090/api/aerun/health` should return JSON with `"status": "ok"`, e.g. `{"service":"aerun-backend","environment":"local","request_id":"...","status":"ok"}`.

   The first launch creates the local SQLite database in `backend/pb_data/` and prints a one-time PocketBase administrator setup URL; open that URL in a browser to create the first administrator (superuser) account. The URL looks like `http://127.0.0.1:8090/_/#/pbinstall/<token>` and **lives for 30 minutes**. If it expires, delete `backend/pb_data/` and start the backend again to get a fresh one (this also wipes the local database — only do it before you have real content).
   > Ignore the line `(you can also create your first superuser by running: go run . superuser upsert EMAIL PASS)` printed next to the URL: this process intentionally rejects command-line arguments, so that command fails. Use the installer URL.

   To restart the backend without rebuilding it (you changed only the frontend): `npm run dev:backend -- --no-build`.

3. **In a terminal, start the frontend from the repository root:**

   ```bash
   npm run dev
   ```

   Success looks like:

   ```
   VITE v7.3.1  ready in ... ms
   ➜  Local:   http://localhost:5173/
   ```

4. Open the address shown by Vite (normally
   [http://localhost:5173](http://localhost:5173)). The frontend uses the
   local backend at `http://127.0.0.1:8090` by default.

### First administrator and first member

Creating the PocketBase superuser (step 2) does **not** by itself give you a forum administrator: the forum admin panel needs a forum account with the `root` role, and a fresh database has no forum accounts at all. The first forum administrator is the superuser's forum account, created once like this:

1. In the browser, register a normal forum account on `http://localhost:5173` (sign-up link). Registration works locally, but note: **no verification email is sent** on a local launch (there is no mail server configured), so the new account stays `pending` and unverified and cannot post yet — that is expected.
2. Open the PocketBase admin panel at `http://127.0.0.1:8090/_/` and log in as the superuser you created in step 2.
3. Go to the `users` collection, open the account you just registered, and set **Verified** on, **Status** to `active`, and **Role** to `root`. Save.
4. That account can now log in to the forum, post, and open the forum admin panel.

> The steps above are for a local launch. On the production server the
> PocketBase panel is not public (Caddy answers `403` from outside), so
> direct database work there goes through an SSH tunnel — see
> "Direct database access" in [DEPLOY.md](DEPLOY.md).

Without a browser you can do the same with `curl` (advanced): create the superuser with the installer token (`POST /api/collections/_superusers/records` with header `Authorization: Bearer <token from the installer URL>`, body `{"email":"...","password":"...","passwordConfirm":"..."}`), then register via `POST /api/aerun/auth/register`, then — authenticated as the superuser — `PATCH /api/collections/users/records/<user-id>` with `{"verified":true,"status":"active","role":"root"}`.

### Stopping the servers

* **Backend:** run `npm run dev:backend:stop` (same command on every OS). The backend runs detached, so closing the terminal does not stop it, and Ctrl+C does not stop it either — always use the stop command.
* **Frontend:** press **Ctrl+C** in its terminal (it may take a few seconds to exit).

### Troubleshooting

| Symptom | What to do |
|---|---|
| `go: command not found` / `'go' is not recognized` | Go is not in `PATH` — close and reopen the terminal; if it persists, add Go's `bin` folder to `PATH` (see Prerequisites) and run `go version` to check |
| `go.mod file not found in current directory` | You ran a Go command from the repository root — the backend lives in `backend/`; use `npm run dev:backend` from the root instead |
| `bind: address already in use` on port 8090 | The old backend is still running — run `npm run dev:backend:stop` first, then `npm run dev:backend` again (`dev:backend` also stops the old backend itself, so this should not normally happen) |
| `npm ci` fails with `ERR!` | Check the Node.js version (`node --version` — needs 20.19+/22.12+), delete `node_modules/` and run `npm ci` again; no `--legacy-peer-deps` is needed |
| `startup rejected ... command-line arguments are not supported` | You passed arguments to the backend (e.g. `superuser upsert`) — the process takes no arguments; configure it only through environment variables (see `backend/.env.example`) or the installer URL |
| Installer URL expired (30 minutes passed) | Delete `backend/pb_data/` and start the backend again — a fresh installer URL is printed (this wipes the local database) |
| Registered but cannot post (`403`) | The account is `pending` and unverified — locally no verification email is sent; a superuser must set Verified + Status `active` in the PocketBase admin panel (see "First administrator and first member") |

For deployment and operational commands, see [DEPLOY.md](DEPLOY.md).

### License

Distributed under the **MIT License**. See [LICENSE](LICENSE) for more information.
