<div align="center">
  <img src="./client/public/favicon.svg" width="68" height="68" alt="Mots Logo" />
  <h1>Mots · French Vocabulary Workspace</h1>
  <p><strong>A lightweight, self-hosted French vocabulary &amp; FSRS workbench for Chinese speakers — with curated Belgian French decks.</strong></p>
  <p><em>Zero-pip Python 3.12 stdlib + SQLite WAL + React 19 single-user study workspace with Node-free GitHub-to-VPS auto-deploy.</em></p>
  <p><a href="./README.md">简体中文</a> · <strong>English</strong></p>
  <p>
    <img src="https://img.shields.io/badge/Python%203.12-Zero--Pip%20Stdlib-1D3E8A?style=flat-square&logo=python&logoColor=white" alt="Python 3.12 Zero-Pip Stdlib" />
    <img src="https://img.shields.io/badge/Database-SQLite%20WAL-3B6EA5?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite WAL" />
    <img src="https://img.shields.io/badge/Frontend-React%2019%20%C2%B7%20Vite%206%20%C2%B7%20Tailwind%204-9E2A47?style=flat-square&logo=react&logoColor=white" alt="React 19 Vite 6 Tailwind 4" />
    <img src="https://img.shields.io/badge/Algorithm-Simplified%20FSRS-2E6F40?style=flat-square" alt="Simplified FSRS" />
    <img src="https://img.shields.io/badge/Vocabulary-11%20Decks%20%C2%B7%206%2C800%2B%20Entries-1D3E8A?style=flat-square" alt="11 Decks · 6,800+ Entries" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-PolyForm--Noncommercial--1.0.0-6B7280?style=flat-square" alt="License: PolyForm-Noncommercial-1.0.0" /></a>
  </p>
  <p>
    <a href="#preview">Screenshots</a> ·
    <a href="#why">Why Mots</a> ·
    <a href="#comparison">Comparison</a> ·
    <a href="#features">Features</a> ·
    <a href="#books">Book Catalog</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#quickstart">Quickstart</a> ·
    <a href="#shortcuts">Shortcuts</a> ·
    <a href="#license">License</a>
  </p>
</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/desktop-workspace-dark.webp" />
  <img src="./docs/assets/desktop-workspace-light.webp" alt="Mots desktop two-pane French dictionary and FSRS workspace" width="100%" />
</picture>

<a id="preview"></a>

## 📸 Screenshots & Interactive Demo (Warm Paper Light & Deep Ink Dark)

### Core Workflow Demo (Accent/Ligature Search · Gender Colors & 6 Tenses · Quiet Rating & `Z` Undo)

![Mots interactive workflow demo GIF](./docs/assets/mots-demo.gif)

### Desktop Two-Pane French Dictionary & FSRS Workspace

| Warm Paper (Light) | Deep Ink (Dark) |
| :---: | :---: |
| ![Mots desktop two-pane French dictionary and FSRS workspace (Light)](./docs/assets/desktop-workspace-light.webp) | ![Mots desktop two-pane French dictionary and FSRS workspace (Dark)](./docs/assets/desktop-workspace-dark.webp) |

### Mobile Flashcard Mode (Gender Color-Coding & Full-Sentence Audio)

| Warm Paper (Light) | Deep Ink (Dark) |
| :---: | :---: |
| <img src="./docs/assets/mobile-flashcard-light.webp" alt="Mots mobile flashcard mode (Light)" width="280" /> | <img src="./docs/assets/mobile-flashcard-dark.webp" alt="Mots mobile flashcard mode (Dark)" width="280" /> |

### 26-Week Seine-Blue Heatmap & Uncapped Cumulative Curve

| Warm Paper (Light) | Deep Ink (Dark) |
| :---: | :---: |
| ![Mots 26-week Seine-blue heatmap and cumulative curve (Light)](./docs/assets/stats-heatmap-light.webp) | ![Mots 26-week Seine-blue heatmap and cumulative curve (Dark)](./docs/assets/stats-heatmap-dark.webp) |

> Note: Screenshots and the demo GIF were generated from a simulated mock deck, original vector illustrations, and synthetic study logs — no real personal data is included.

<a id="why"></a>

## 💡 Why Mots?

Most vocabulary tools miss the mark for Chinese speakers learning everyday French (especially in Belgium):

- **Commercial apps** add subscription paywalls, streak anxiety, and popup noise while rarely handling regional French differences or customizable SRS.
- **Generic flashcard apps (raw Anki + `.apkg`)** are powerful, but template maintenance, cross-device sync, and quick dictionary lookup feel fragmented.
- **Popular typing-based OSS apps** (e.g. Qwerty Learner, TypeWords) excel at English muscle memory, not French grammatical gender, 6-tense verb conjugations, accent/ligature folding, or Belgian vocabulary.
- **Heavy self-hosted stacks** require Docker, PostgreSQL, Node/PM2, SMTP, and multi-user auth — far more ops overhead than a single learner needs.

**Mots** takes the minimalist path: a **single-user, self-hosted** French vocabulary workbench with **zero third-party `pip` dependencies**, a **`128 MB` memory cap**, single-passcode (`APP_PASSCODE`) access, and **GitHub-driven Node-free VPS auto-deploy** that rolls out updates in ~2 minutes after pushing to `main`.

<a id="comparison"></a>

## 🔍 Comparison with Similar Projects

| Dimension | Mots (`mots-fr`) | Anki + `bonorca` Deck | Qwerty Learner / TypeWords | OuiLearn (OSS French App) | Traditional Self-Hosted / Commercial |
| --- | --- | --- | --- | --- | --- |
| **Learner Language & Region** | **Chinese speakers**, France + **Belgian French** (`septante/nonante`, `déjeuner (BE)`) | Chinese definitions; no curated Belgian survival decks | Chinese UI, focused primarily on **English** decks & articles | **English speakers**, France + Québec French | Broad courses; rarely focused on Chinese → Belgian French |
| **French-Specific UX** | Gender colors & article splitting, core 6-tense accordion, accent/ligature-folded search, per-form audio | Static card templates; no integrated dictionary search pane | Typing/dictation drills; no gender/conjugation/ligature system | Comprehensive (lessons, reading, grammar, gender & verb drills) | Varies; deep features often paywalled |
| **SRS & Flow** | Simplified FSRS + `04:00` UTC+8 rollover + **atomic 1-step undo (`Z`/`⌘Z`)** + quiet no-toast rating | Full native FSRS/SM-2 with heavy UI & steeper setup | Typing streaks, mistake lists, or lightweight curves | Native FSRS with graded plans | Proprietary scheduling or gamified nudges |
| **Audio & Phonics** | Real word/form/**all-example** MP3 + `0.75×` slow mode + single-shot `speechSynthesis` fallback + *5-Min Phonics* | Offline audio; lacks quick slow-rate toggle & phonics sheet | Focused on UK/US English audio | System France/Québec TTS | Slow audio & example playback often gated behind paid tiers |
| **Hosting & Ops** | **Python 3.12 stdlib + SQLite WAL**; Node-free VPS with 2-min GitHub Release auto-deploy | Desktop/mobile app + AnkiWeb or self-hosted Sync Server | Static/client-side; progress often lives in browser storage | Native offline installers (Android / Desktop) | Docker + Postgres + account systems, or cloud lock-in |

<a id="features"></a>

## ✨ Key Features

- **🇫🇷 Built Around French Quirks**: Dual-color masculine/feminine headwords with automatic article splitting (Seine blue vs. burgundy); verb conjugation tables highlighting the 6 core tenses first (*présent*, *passé composé*, *imparfait*, *futur simple*, *futur proche*, *impératif*) with one-click expansion; independent audio for inflected forms; accent and `œ/æ` ligature-folded search (`ecole` → `l'école`, `oeuf` → `œuf`, strips leading articles while protecting `d'accord`, plus Chinese meaning search and click-to-lookup inside examples); built-in *5-Minute French Phonics* reference drawer.
- **🧠 Cross-Deck Simplified FSRS & Atomic Undo**: Memory state is keyed by stable `wordSlug` across all 11 decks (decoupled from dictionary rebuilds). New cards offer 3 ratings (`Again 10m` without incrementing `lapses` / `Hard 2d` / `Good 4d`), auto-graduate to mastered when `good` hits `reps >= 2 && stability >= 21`, support direct master (`+30d`) and quick enqueue, and align day boundaries to `04:00` UTC+8. Routine success toasts are removed; `Z / Ctrl+Z (⌘Z)` and subtle `Undo2` buttons (flashcard, detail bar, and narrow `< 960px` list) invoke `POST /api/words/<slug>/undo` to atomically verify `version` inside `BEGIN IMMEDIATE`, restore/delete `WordMemory`, remove `ReviewLog`, and decrement `StudyDaily.durationSec`.
- **🔊 Full-Sentence Audio, `0.75×` Slow Mode & TTS Fallback**: Leading speaker buttons appear on every bilingual example in both detail and flashcard views, supporting `1.0× / 0.75×` pitch-preserved slow playback. Missing or failing MP3s gracefully fall back once to browser French `speechSynthesis` (`fr-FR` / `fr-BE` preferred), stopping automatically when switching words, views, or closing mobile drawers.
- **🎨 Cross-Language Illustrations & Mobile Ergonomics**: Matches `Word Atlas` (CC BY 4.0) WebP illustrations with French-English false-friend filtering and a zoomable lightbox. Mobile layouts respect `100dvh` and `safe-area-inset`, hide `<kbd>` keycaps under `640px`, enlarge rating targets to `h-11`, and keep unrevealed flashcards clean with a single full-width reveal button. Background prefetching fetches the next 3 details/images and 2 audios (respecting `saveData` / `2g`), paired with optimistic rating updates and `1.5s` debounced book-counter sync.
- **📊 26-Week Heatmap, Uncapped Cumulative Curve & Anti-AFK Timer**: The header `今日 N` pill opens a two-tab stats/preferences modal featuring 6 overview cards, a 26-week Seine-blue SVG heatmap, and trend charts defaulting to **Cumulative Curve** (alongside stacked daily counts and daily focus duration) with `14d / 30d / 90d / All` ranges. `All` starts dynamically at `firstStudyDate` with no upper day cap, switching to `YYYY-MM-DD` labels on `All`/multi-year spans with a compact `start → current (net +N)` readout. Focus duration counts only `<= 60s` active interaction gaps (paused when hidden, capped at `300s` per review, idempotent by `requestId`). Includes System / Light / Dark themes and Chinese masking (`H`).
- **🔄 GitHub as Single Source of Truth & Node-Free VPS Auto-Deploy**: Pushing to `main` triggers `.github/workflows/build-release.yml` to run pre-checks (`py_compile`, `bash -n`, `tsc --noEmit`, `vite build`) and publish a rolling `latest-build` Release (`mots-fr-bundle.tar.gz` uploaded first, `mots-fr-manifest.json` second). The VPS needs **no Node.js**: `deploy/mots-fr-autodeploy.timer` polls every 2 minutes via `deploy/mots-autodeploy.sh` (IPv4-first with dual-stack fallback), verifies SHA-256 and `py_compile`, atomically swaps `server/` and `dist/` via `.next/.prev` with automatic rollback on restart failure, and never touches `/var/lib/mots-fr` or `/etc/default/mots-fr`. Schema migrations run idempotently on startup alongside daily `mots-progress-v2` online SQLite snapshots.

<a id="books"></a>

## 📚 Book Catalog (11 Decks · 6,800+ Entries)

| Group | Deck | Size / Highlights |
| --- | --- | --- |
| **Belgian Daily Survival**<br>(6 decks, starred by default) | Greetings & Help (`be-greetings`) | `78` entries |
| | Dining & Café (`be-dining`) | `96` entries |
| | Belgian French Specials (`be-belgium`) | `26` entries (e.g. `septante / nonante`; separates Belgian breakfast `déjeuner (BE)` from French lunch `déjeuner`) |
| | Transit & Street Signs (`be-transit`) | `75` entries |
| | Grocery, Pharmacy & Living (`be-living`) | `79` entries |
| | Cognates & False Friends (`be-cognates`) | `54` entries (e.g. `librairie / actuellement / attendre`) |
| **CEFR Graded Core**<br>(5 decks, A1 → C1) | CEFR A1 · Foundations (`cefr-a1`) | High-frequency beginner survival vocabulary |
| | CEFR A2 · Everyday (`cefr-a2`) | Shopping, travel, home, and daily life |
| | CEFR B1 · Intermediate (`cefr-b1`) | Socializing, opinions, campus, and workplace |
| | CEFR B2 · Upper-Intermediate (`cefr-b2`) | News, abstract topics, and structured writing |
| | CEFR C1 · Advanced (`cefr-c1`) | Academic, cultural, institutional, and nuanced prose |

<a id="architecture"></a>

## 🏗️ Architecture

```mermaid
flowchart LR
  Browser["Browser (React 19 SPA)"] --> Nginx["Nginx (/_auth_check · private /media/ & Range)"]
  Nginx --> Server["Python 3.12 Stdlib (ThreadingHTTPServer · SQLitePool 8)"]
  Server --> DB[("SQLite WAL (Dictionary · FSRS · Stats)")]
  GitHub["GitHub Actions (build-release.yml · latest-build)"] --> Timer["VPS systemd.timer (mots-autodeploy.sh · 2-min atomic swap)"]
  Timer --> Server
```

> Note: `workers/`, `wrangler.jsonc.example`, and `scripts/export_d1_sql.py` remain in the repo as unsynced Cloudflare Workers + D1 + R2 backup templates. The active primary runtime is the VPS Python + SQLite stack.

<a id="quickstart"></a>

## 🚀 Quickstart & Node-Free VPS Auto-Deploy

Prerequisites: Python 3.12+, Node.js 20+ (used only locally or in CI to build the frontend; **not required on the VPS**).

Before first launch, build `.build/mots.db` and `.build/media/` locally from upstream sources using `python3 scripts/build_mots_dataset.py` (see [docs/deployment.md](docs/deployment.md#离线构建词库跨平台), Chinese guide).

> **Single-user boundary**: This project is designed for **single-user self-hosting** — anyone sharing the same `APP_PASSCODE` shares all learning progress and statistics. Deploy separate instances and databases for independent users.

### Local Full-Stack Dev

```bash
cd client && npm install && npm run build && cd ..

DEV_MODE=1 \
APP_PASSCODE=dev-local-test \
MOTS_DB=.build/mots.db \
MOTS_MEDIA_DIR=.build/media \
MOTS_STATIC_DIR=client/dist \
MOTS_HOST=127.0.0.1 \
MOTS_PORT=8098 \
python3 server/vps_server.py
```

Open `http://127.0.0.1:8098` to test login, accent-folded search, audio playback, HTTP Range requests, and FSRS review.

### VPS Auto-Deploy Overview

1. Follow [docs/deployment.md](docs/deployment.md) once to create `/opt/mots-fr`, configure `mots-fr.service`, Nginx, and `/etc/default/mots-fr`, and upload your locally built `mots.db` + `media/`.
2. Install and enable `deploy/mots-autodeploy.sh` and `deploy/mots-fr-autodeploy.{service,timer}`.
3. From then on, push commits to `main` on GitHub; Actions publishes the rolling `latest-build` Release and the VPS automatically pulls, verifies, and swaps within ~2 minutes (or run `sudo /opt/mots-fr/deploy/mots-autodeploy.sh` manually).

### Documentation

- [Deployment & Upgrade Guide (zh-CN)](docs/deployment.md): environment variables, cross-platform offline dataset builder, Nginx + systemd + daily `mots-progress-v2` backup, and GitHub Release Node-free auto-deploy.
- [Architecture Notes (zh-CN)](docs/architecture.md): schema, simplified FSRS & `04:00` rollover, atomic undo rollback, deduplicated stats, `SQLitePool` lock ordering, audio fallback, and frontend prefetching.

<a id="shortcuts"></a>

## ⌨️ Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `J / ↓` | Next word (also `→` in flashcard mode) |
| `K / ↑` | Previous word (also `←` in flashcard mode) |
| `Space` | Play audio or reveal flashcard |
| `A/S/D · 1/2/3` | Again / Hard / Good |
| `F / 4 / M` | Mark mastered / unmaster |
| `Z / Ctrl+Z (⌘Z)` | Undo last review or master action |
| `H` | Toggle Chinese meaning mask |
| `R` | Toggle `0.75×` pitch-preserved slow audio |
| `/` | Open and focus search |
| `Esc` | Close drawer, modal, or search |

<a id="license"></a>

## 📄 License & Data Attribution

- **Source Code ([PolyForm-Noncommercial-1.0.0](LICENSE))**: Application source code, SQL migrations, CI workflow, and build/deploy scripts are licensed under the **PolyForm Noncommercial License 1.0.0**. Free for personal reading, study, modification, and noncommercial self-deployment; **commercial use is prohibited without permission from the copyright holder** (aligned with the `CC BY-NC-SA 4.0` French deck). **`LICENSE` covers source code only**, not third-party datasets or media.
- **Third-Party Data & Media**:
  - Core French vocabulary, inflections, and example audio come from [`bonorca/the-only-french-deck`](https://github.com/bonorca/the-only-french-deck) (**CC BY-NC-SA 4.0**).
  - Cross-language mnemonic illustrations come from [`designfuchen/word-atlas`](https://github.com/designfuchen/word-atlas) (**CC BY 4.0**).
  - Curated Belgian vocabulary text (`data/belgium_curated.json`) ships in-repo; optional offline macOS TTS is skipped automatically on Linux/Windows (or with `--skip-tts`), falling back to browser French Web Speech TTS at runtime.
- **Compliance Notice**: Prebuilt `.build/mots.db` and `.build/media/` archives are **not** distributed in this repository. Users must build them locally from upstream sources and **must not use builds containing `CC BY-NC-SA 4.0` data/audio for any commercial purpose**.
