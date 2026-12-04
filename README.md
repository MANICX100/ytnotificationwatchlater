<div align="center">

<img src="src/icons/icon.svg" alt="YouTube Notification Watch Later icon" width="96" height="96" />

# YouTube Notification Watch Later

**One-click Watch Later inside YouTube's notification menu — plus Clear Watched & Clear All controls for Watch Later and all playlists you own — engineered for zero idle overhead.**

[![Build & Test](https://github.com/MANICX100/ytnotificationwatchlater/actions/workflows/build-and-test.yml/badge.svg)](https://github.com/MANICX100/ytnotificationwatchlater/actions/workflows/build-and-test.yml)
[![Latest Release](https://img.shields.io/github/v/release/MANICX100/ytnotificationwatchlater?sort=semver&label=Release&logo=github)](https://github.com/MANICX100/ytnotificationwatchlater/releases/latest)
[![Tag](https://img.shields.io/github/v/tag/MANICX100/ytnotificationwatchlater?label=Tag)](https://github.com/MANICX100/ytnotificationwatchlater/tags)
[![Downloads](https://img.shields.io/github/downloads/MANICX100/ytnotificationwatchlater/total?label=Downloads&logo=github)](https://github.com/MANICX100/ytnotificationwatchlater/releases)
[![License: MIT](https://img.shields.io/github/license/MANICX100/ytnotificationwatchlater?color=blue)](LICENSE)

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-4285F4?logo=googlechrome&logoColor=white)](#installation)
[![Chrome 111+](https://img.shields.io/badge/Chrome-111%2B-4285F4?logo=googlechrome&logoColor=white)](#chrome--chromium-edge-brave-opera-vivaldi)
[![Firefox 128+](https://img.shields.io/badge/Firefox-128%2B-FF7139?logo=firefox&logoColor=white)](#firefox--gecko-desktop--android)
[![Chromium Browsers](https://img.shields.io/badge/Chromium-Edge%20%7C%20Brave%20%7C%20Opera%20%7C%20Vivaldi-0078D7)](#chrome--chromium-edge-brave-opera-vivaldi)
[![Packages](https://img.shields.io/badge/Packages-CRX3%20%7C%20XPI%20%7C%20Unpacked-2ea44f)](https://github.com/MANICX100/ytnotificationwatchlater/releases/latest)

[![Zero Dependencies](https://img.shields.io/badge/Runtime%20Dependencies-0-brightgreen)](#performance-architecture)
[![No Background Worker](https://img.shields.io/badge/Background%20Worker-None-brightgreen)](#performance-architecture)
[![Zero Idle Observers](https://img.shields.io/badge/Idle%20Observers-0-brightgreen)](#performance-architecture)
[![Zero Permissions](https://img.shields.io/badge/Permissions-None-success)](#privacy--security)
[![Trusted Types](https://img.shields.io/badge/Trusted%20Types-Compliant-blueviolet)](#privacy--security)
[![Bundle Size](https://img.shields.io/badge/JS%20%2B%20CSS%20(gzip)-~15%20KB-informational)](#performance-metrics)

[![Last Commit](https://img.shields.io/github/last-commit/MANICX100/ytnotificationwatchlater)](https://github.com/MANICX100/ytnotificationwatchlater/commits/main)
[![Repo Size](https://img.shields.io/github/repo-size/MANICX100/ytnotificationwatchlater)](https://github.com/MANICX100/ytnotificationwatchlater)
[![Issues](https://img.shields.io/github/issues/MANICX100/ytnotificationwatchlater)](https://github.com/MANICX100/ytnotificationwatchlater/issues)
[![GitHub Stars](https://img.shields.io/github/stars/MANICX100/ytnotificationwatchlater?style=social)](https://github.com/MANICX100/ytnotificationwatchlater/stargazers)

</div>

---

## Overview

**YouTube Notification Watch Later** supercharges YouTube's Watch Later and playlist workflow without adding any background or idle browser overhead:

### 1. Notification Menu Watch Later Button
- **One-click add & undo toggle** — adds a crisp Watch Later icon stacked cleanly beneath the `⋮` overflow menu on video notifications (`ytd-notification-renderer` and `ytd-comment-notification-renderer`).
- **Supports all video notifications** — regular uploads, livestreams (`/live/`), Shorts (`/shorts/`), premieres, and video comment replies (`/watch?v=...&lc=...`), while cleanly skipping non-video community/channel notifications.
- **Native YouTube integration** — dispatches YouTube's native `yt-action` (`yt-service-request`) directly on `ytd-app`, automatically supporting multi-account sessions, Brand Accounts, and YouTube's native *"Saved to Watch later"* toast notification.

### 2. Clear Watched & Clear All — While Watching & On Playlist Pages
- **Watch Later (`WL`) while watching** — adds **Clear watched** and **Clear all** buttons directly in the watch-page playlist panel (`ytd-playlist-panel-renderer`) so you can clean Watch Later without leaving or interrupting the current video.
- **Works on all playlists you own** — automatically appears on any **public, unlisted, or private** playlist that you own (both while watching `/watch?v=...&list=...` and on `/playlist?list=...`), and stays completely hidden on third-party playlists and auto-generated Mixes (`RD...`, `LL`, `UU...`).
- **Safe watched detection (`>= 90%`)** — removes finished videos (including skipped outros and the currently playing video if >= 90% complete) while leaving partially watched videos untouched.
- **Full pagination & fast batch removal** — paginates through large playlists via YouTube's InnerTube `/browse` API and removes videos in batches of 50 via `/browse/edit_playlist` (with automatic `yt-service-request` fallback), pruning cleared rows from the UI immediately.
- **Inline 2-click confirmation** — first click arms a 4-second confirmation prompt (`Confirm watched?` / `Confirm clear all?`) to prevent accidental wipes with zero blocking browser dialogs.
- **Automatic Dark & Light theme support** — styled exclusively with YouTube's own `--yt-spec-*` CSS custom properties.

---

## Performance Architecture

Performance is the #1 design constraint of this extension. Typical YouTube extensions attach a `MutationObserver` to `document.body` (firing hundreds of callbacks per second during playback, live chat, and scrolling) and spin up background workers. This extension eliminates every one of those costs:

| Technique | Why It Matters |
| :--- | :--- |
| **No background service worker** | `0` background processes, `0` IPC hops, `0 B` memory footprint when YouTube isn't open. |
| **Zero idle `MutationObserver`s** | During normal browsing, video playback, and even on watch/playlist pages, **zero `MutationObserver`s are active**. Notification observation wakes lazily on bell click and disconnects the instant `tp-yt-iron-dropdown` closes. |
| **SPA event-driven playlist bar** | Playlist controls react solely to YouTube's native passive `yt-navigate-finish` and `yt-page-data-updated` events — with an O(1) `indexOf('list=')` fast exit on non-playlist URLs and zero network calls until you click & confirm. |
| **Single delegated click handler** | One capture-phase click listener on `ytd-popup-container` serves all notification buttons — `0` per-item listener allocations and `0` leaks on DOM recycling. |
| **Template `cloneNode(true)` + `WeakMap`** | The SVG button template is constructed once lazily on first notification open via `createElementNS` and cloned in native C++. Node references are tracked in a `WeakMap` for O(1) lookup with zero GC retention. |
| **Zero-allocation URL parsing** | Extracts 11-char video IDs and playlist IDs using pure `indexOf` + charCode bounds checks (no `new URL()`, no `RegExp` allocations). |
| **Single-frame rAF coalescing** | Batch-appended notifications (including infinite scroll inside the drawer) are coalesced into a single `requestAnimationFrame` pass with zero forced layout reads. |
| **O(1) CSS selectors + CSS Containment** | Zero `:has()` selectors; every interactive control uses `contain: layout style paint` so hovering or toggling never reflows surrounding lists. |
| **`document_idle` JS + `document_start` CSS** | Zero impact on First Contentful Paint (FCP) or Largest Contentful Paint (LCP), with zero flash of unstyled content in both Chrome and Firefox. |

### Performance Metrics

Measured locally with `bun test`:

- **100,000 video + playlist URL parses + 500 notification button injections:** `< 20 ms` total.
- **Script + Stylesheet payload:** `~15 KB` gzipped total (`13.7 KB` JS + `1.1 KB` CSS).
- **Complete packaged extension (incl. 4 PNG icons):** `~31 KB` (`.crx` / `.xpi`).
- **Idle `MutationObserver` count during video playback & playlist browsing:** `0`.
- **Polling timers (`setInterval`):** `0`.

---

## Installation

Download the latest release assets from the [**GitHub Releases**](https://github.com/MANICX100/ytnotificationwatchlater/releases/latest) page. Every tagged release includes:

- `yt-notification-watch-later-vX.Y.Z-chrome.crx` — signed CRX3 package for Chromium browsers
- `yt-notification-watch-later-vX.Y.Z-firefox.xpi` — XPI package for Firefox / Gecko browsers
- `yt-notification-watch-later-vX.Y.Z-chrome-unpacked.zip` — unpacked Chrome/Chromium extension
- `yt-notification-watch-later-vX.Y.Z-firefox-unpacked.zip` — unpacked Firefox extension
- `SHA256SUMS.txt` — SHA-256 verification checksums

> Ready-to-load unpacked folders are also checked directly into [`unpacked/chrome/`](unpacked/chrome/) and [`unpacked/firefox/`](unpacked/firefox/) if you clone the repository.

### Chrome / Chromium (Edge, Brave, Opera, Vivaldi)

#### Option 1: Load Unpacked (Recommended for Chrome)
1. Download and extract `yt-notification-watch-later-vX.Y.Z-chrome-unpacked.zip` (or use `unpacked/chrome/` from this repo).
2. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the extracted folder containing `manifest.json`.

#### Option 2: Install `.crx` Package
- In Chromium browsers that allow local CRX sideloading (or enterprise/developer builds), open `chrome://extensions`, enable **Developer mode**, and drag-and-drop `yt-notification-watch-later-vX.Y.Z-chrome.crx` onto the page.
- *(Note: Standard stable Google Chrome on Windows/macOS restricts off-store `.crx` installs; use Option 1 Unpacked if Chrome blocks the `.crx`.)*

### Firefox / Gecko (Desktop & Android)

Requires **Firefox 128+** (which introduced Manifest V3 `content_scripts[].world: "MAIN"`).

#### Option 1: Install `.xpi` Package
- On **Firefox Developer Edition**, **Nightly**, **ESR**, **LibreWolf**, or **Waterfox** (with `xpinstall.signatures.required` set to `false` in `about:config`):
  1. Open `about:addons`.
  2. Click the gear icon → **Install Add-on From File…**
  3. Select `yt-notification-watch-later-vX.Y.Z-firefox.xpi`.

#### Option 2: Load Unpacked (Any Firefox Release)
1. Download and extract `yt-notification-watch-later-vX.Y.Z-firefox-unpacked.zip` (or use `unpacked/firefox/` from this repo).
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…** and select `manifest.json` inside the extracted folder.

---

## Privacy & Security

- **Zero permissions requested** — no `tabs`, `storage`, `cookies`, `history`, or `scripting` permissions; runs strictly on `https://www.youtube.com/*`.
- **Zero network requests to third-party servers** — communicates solely with YouTube's own page runtime and InnerTube endpoints on `https://www.youtube.com`.
- **100% Trusted Types compliant** — never uses `innerHTML`, `outerHTML`, or `insertAdjacentHTML`.
- **Zero telemetry, zero analytics, zero external scripts.**

---

## Development & Building from Source

### Prerequisites
- Python 3.10+ with `cryptography` and `pillow` (`pip install cryptography pillow`)
- [Bun](https://bun.sh/) (for running JS unit/DOM/performance tests)

### Build All Packages (CRX3, XPI, & Unpacked)
```bash
# Optional: regenerate PNG icons from scripts/generate_icons.py
python3 scripts/generate_icons.py

# Build unpacked/chrome, unpacked/firefox, dist/*.crx, dist/*.xpi, dist/*-unpacked.zip & SHA256SUMS.txt
python3 scripts/build.py

# Optional: sign CRX3 with a persistent RSA key (kept out of git via .gitignore)
python3 scripts/build.py --key release-key.pem
```

### Run Tests & Verification
```bash
# JS unit, DOM lifecycle, playlist clear, Polymer recycling, Trusted Types & performance tests
bun test

# Verify CRX3 protobuf header + RSA SHA-256 signature, XPI archive, unpacked dirs & SHA256SUMS
python3 -m unittest discover -s tests -v
```

### Repository Layout
```text
├── src/
│   ├── content.js              # Zero-idle-overhead MAIN-world content script
│   ├── content.css             # Theme-aware native styles with CSS containment
│   ├── manifest.chrome.json    # Chrome MV3 manifest (Chrome 111+)
│   ├── manifest.firefox.json   # Firefox MV3 manifest (Firefox 128+)
│   └── icons/                  # Vector SVG master + 16/32/48/128px PNG icons
├── unpacked/
│   ├── chrome/                 # Ready-to-load unpacked Chrome extension
│   └── firefox/                # Ready-to-load unpacked Firefox extension
├── scripts/
│   ├── build.py                # Builds CRX3, XPI, unpacked folders & zips + SHA256SUMS
│   └── generate_icons.py       # Supersampled PNG icon generator
├── tests/
│   ├── content.test.js         # Unit, DOM, playlist clear, lifecycle & performance tests
│   └── test_build.py           # CRX3 cryptographic verifier & package tests
└── .github/workflows/
    └── build-and-test.yml      # Automated CI build & test workflow
```

---

## License

Released under the [MIT License](LICENSE).
