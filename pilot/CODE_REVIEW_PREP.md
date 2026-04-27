# Pilot — External code review package

This document orients **external reviewers** to the Pilot codebase: what it does, how to run it safely, and where the risk surface is.

**Review scope:** Every **first-party** file under `pilot/` listed in **§5 Complete review manifest** must be read and signed off (logic, security, and correctness). The list is the definition of done for “full code review.” Optional ordering for depth-first review is in **§5.1**; it does not reduce scope.

**Repository path (local):** `pilot/` under the parent monorepo/workspace.

**Single-file bundle (whole project for reviewers):** run `npm run bundle-review` in `pilot/` to generate **`CODE_REVIEW_FULL_BUNDLE.md`** (~1 MB, all first-party sources in one document; `.env` is never included). Share that file or a PDF export of it.

**Do not request or accept:** real `.env` files, API keys, screenshots containing credentials, or session archives from production machines.

---

## 1. Product summary

**Pilot** is a Windows-focused **Electron** desktop app that:

- Runs in the **system tray** with a small always-on-top window.
- Uses **Anthropic’s Messages API (beta)** with the **Computer Use** tool (`computer_20250124`, beta header `computer-use-2025-01-24`) to drive **mouse, keyboard, and scrolling** via **`@nut-tree-fork/nut-js`** from screenshots of the primary display.
- Implements a **global kill switch** (default `Control+Alt+Escape`) that aborts in-flight API calls and stops automation.
- Persists **session transcripts**, optional **screenshots**, and **usage/cost** data locally (`better-sqlite3` + files under the user app data directory).

**Primary user risk:** the agent can operate the **real desktop** of the user running the app (any visible window, including browsers and IDEs). Treat this as **high trust / high impact** software.

---

## 2. Tech stack

| Area | Choice |
|------|--------|
| Desktop shell | Electron 41, Electron Forge, Webpack |
| UI | React 19, Tailwind 4, shadcn-style components |
| LLM | `@anthropic-ai/sdk` (beta messages + computer tool) |
| Input automation | `@nut-tree-fork/nut-js` |
| Images | `sharp` (resize for API) |
| Local storage | `better-sqlite3`, JSON files on disk |
| Env | `dotenv` (see `.env.example`) |

**Target OS (v1):** Windows 10/11 (paths and capture logic assume Windows in several places).

---

## 3. How to build and run (reviewer machine)

1. **Node** compatible with `package.json` (project uses modern Electron; Node 20+ recommended).
2. Copy **`.env.example`** → **`.env`** and set **`ANTHROPIC_API_KEY`** only in your local file (never commit). Optional: **`PILOT_KILL_SWITCH`** (Electron accelerator string).
3. From `pilot/`:
   - `npm install`
   - `npm start` (prestart frees Forge ports via `scripts/free-forge-ports.cjs`)

**Packaging:** `npm run package` / `make` per Electron Forge (see `forge.config.ts`). Native modules (`sharp`, `nut-js`, `better-sqlite3`, `active-win`) are unpacked from asar per Forge config.

---

## 4. Architecture (high level)

```
Tray + BrowserWindow (renderer)
    ↓ preload (contextBridge: `window.pilot`)
    ↓ ipcMain handlers (window.ts + related modules)
Main process
    ├── AgentSession (agent.ts) — screenshot ↔ Claude ↔ tool results ↔ execute()
    ├── executor.ts — nut-js mouse/keyboard/scroll/wait
    ├── kill-switch.ts + anthropic-abort.ts — AbortController + state
    ├── screenshot.ts — desktopCapturer + sharp
    ├── usage-db.ts / usage-* — cost caps and reporting
    ├── action-confirm.ts — optional per-action approval
    └── session-* — persisted chat + screenshots paths
```

**Concurrency model:** `pilot:run-agent` returns immediately with `{ ok: true, sessionId }` while `AgentSession.runTask()` continues asynchronously; completion is signaled via **IPC events** (`agent_run_complete`, timeline events). Reviewers should verify UI and callers do not assume synchronous completion.

---

## 5. Complete review manifest (all files)

**Not in scope for line-by-line author review:** `node_modules/`, `.webpack/`, `out/`, build caches, local `.env`, and any editor/OS junk. **In scope:** everything below (toggle checkboxes as you complete each path).

### 5.0 Repository root & tooling

- [ ] `.env.example` — template only; no secrets
- [ ] `.eslintrc.json`
- [ ] `.gitignore`
- [ ] `CODE_REVIEW_PREP.md` — this handoff (verify it still matches the tree)
- [ ] `components.json` — shadcn config
- [ ] `forge.config.ts` — packaging, asar unpack, `extraResource`
- [ ] `package.json` — scripts, dependencies, `computer-use-2` / local `file:` deps
- [ ] `package-lock.json` — lockfile integrity; run `npm audit` as part of review
- [ ] `postcss.config.mjs`
- [ ] `tsconfig.json`
- [ ] `webpack.main.config.ts`
- [ ] `webpack.plugins.ts`
- [ ] `webpack.renderer.config.ts`
- [ ] `webpack.rules.ts`

### 5.1 Scripts

- [ ] `scripts/free-forge-ports.cjs`
- [ ] `scripts/bundle-for-review.cjs` — generates `CODE_REVIEW_FULL_BUNDLE.md`

### 5.2 `src/components/ui/`

- [ ] `src/components/ui/badge.tsx`
- [ ] `src/components/ui/button.tsx`
- [ ] `src/components/ui/card.tsx`
- [ ] `src/components/ui/dialog.tsx`
- [ ] `src/components/ui/input.tsx`
- [ ] `src/components/ui/scroll-area.tsx`
- [ ] `src/components/ui/separator.tsx`
- [ ] `src/components/ui/switch.tsx`
- [ ] `src/components/ui/textarea.tsx`

### 5.3 `src/lib/`

- [ ] `src/lib/utils.ts`

### 5.4 `src/main/` (main process entry & infrastructure)

- [ ] `src/main/agent-bus.ts`
- [ ] `src/main/agent-pause.ts`
- [ ] `src/main/agent-state.ts`
- [ ] `src/main/anthropic-abort.ts`
- [ ] `src/main/forge.d.ts`
- [ ] `src/main/hotkeys.ts`
- [ ] `src/main/index.ts`
- [ ] `src/main/ipc-broadcast.ts`
- [ ] `src/main/kill-switch.ts`
- [ ] `src/main/logger.ts`
- [ ] `src/main/preload.ts`
- [ ] `src/main/window.ts`

### 5.5 `src/main/services/`

- [ ] `src/main/services/action-confirm.ts`
- [ ] `src/main/services/agent.ts`
- [ ] `src/main/services/anthropic-test.ts`
- [ ] `src/main/services/anthropic.ts`
- [ ] `src/main/services/conversation-compact.ts`
- [ ] `src/main/services/executor.ts`
- [ ] `src/main/services/foreground-window.ts`
- [ ] `src/main/services/pilot-settings.ts`
- [ ] `src/main/services/screenshot.ts`
- [ ] `src/main/services/session-messages-persistence.ts`
- [ ] `src/main/services/session-screenshots.ts`
- [ ] `src/main/services/system-prompt.ts`
- [ ] `src/main/services/usage-db.ts`
- [ ] `src/main/services/usage-events.ts`
- [ ] `src/main/services/usage-override.ts`

### 5.6 Prompts (bundled resources)

- [ ] `src/main/services/prompts/system.md`

### 5.7 `src/renderer/`

- [ ] `src/renderer/agent-event-description.ts`
- [ ] `src/renderer/App.tsx`
- [ ] `src/renderer/index.css`
- [ ] `src/renderer/index.html`
- [ ] `src/renderer/logger.ts`
- [ ] `src/renderer/main.tsx`
- [ ] `src/renderer/pilot-bridge.ts`
- [ ] `src/renderer/pilot-globals.d.ts`
- [ ] `src/renderer/pilot-types.ts`
- [ ] `src/renderer/pilot-vision-modal.tsx`
- [ ] `src/renderer/useAgentEvents.ts`

### 5.8 `src/shared/`

- [ ] `src/shared/agent-run.ts`
- [ ] `src/shared/anthropic-ping.ts`
- [ ] `src/shared/computer-action.ts`
- [ ] `src/shared/ipc-channels.ts`
- [ ] `src/shared/log-levels.ts`
- [ ] `src/shared/persisted-session.ts`
- [ ] `src/shared/pilot-constants.ts`
- [ ] `src/shared/pilot-settings.ts`
- [ ] `src/shared/screenshot-capture.ts`
- [ ] `src/shared/types.ts`
- [ ] `src/shared/usage-pricing.ts`
- [ ] `src/shared/usage-snapshot.ts`

### 5.9 `src/types/`

- [ ] `src/types/ambient-modules.d.ts`

### 5.10 Optional assets

If present in your checkout (referenced by `forge.config.ts` / `window.ts`), review them too:

- [ ] `assets/tray-icon.png` (or equivalent under `assets/`)

**Total manifest paths (source + config):** 78 checkboxes in §5.0–§5.9, plus optional `assets/*` in §5.10.

### 5.11 Suggested depth-first order (same full scope)

Use this **after** you commit to reviewing every file above; it prioritizes safety-critical paths first:

1. `src/main/services/agent.ts`, `executor.ts`, `kill-switch.ts`, `anthropic-abort.ts`, `preload.ts`, `window.ts`, `screenshot.ts`
2. `src/main/services/action-confirm.ts`, `agent-pause.ts`, `agent-state.ts`, `ipc-broadcast.ts`, `hotkeys.ts`, `index.ts`
3. Remaining `src/main/services/*` and `src/shared/*`
4. `src/renderer/*` and `src/components/ui/*`
5. Build/config root files and `scripts/*`

---

## 6. Security and privacy (reviewer checklist)

- [ ] **Secrets:** No API keys in repo; `.env` is gitignored. Confirm no keys in logs (`logger.ts` / `sanitizeForLog`).
- [ ] **IPC:** Renderer cannot invoke arbitrary Node APIs; only `contextBridge` exports. Spot-check new handlers for type validation and path traversal (see `read-debug-screenshot`).
- [ ] **Local data:** Session logs and screenshots may contain **PII or secrets** visible on screen. Document retention and user controls (`pilot-settings`, cleanup).
- [ ] **Supply chain:** Native addons and Electron version — acceptable for internal tool; note for production distribution.
- [ ] **Kill switch:** Confirm behavior when model is mid-request and mid-`typeText` / mouse path.
- [ ] **Computer Use:** Screenshots leave the machine to **Anthropic**; reviewers should treat this as **cloud processing of screen content** (policy/BAA as appropriate for your use case).

---

## 7. Known limitations (as of this handoff)

Useful so reviewers spend time on **bugs** rather than **undocumented gaps**:

1. **Tool coverage:** `parseComputerToolInput` accepts more action types than `executor.ts` implements; some actions throw `notImplemented` (e.g. certain click variants, drag, zoom). Model may request them; execution fails with tool errors.
2. **Click `text` modifier:** Some computer-tool clicks include optional `text`; executor may log and ignore, which can diverge from model intent.
3. **Display scaling:** Windows DPI / fractional scaling should be validated; dimensions use `dipToScreenRect` in places—worth explicit test matrix.
4. **Dependency cleanup:** `package.json` may list `"computer-use-2": "file:.."` to parent workspace; if unused, remove before external release to avoid confusion.
5. **Tray menu:** “Pause Agent” may still be a stub in `src/main/index.ts`—verify against current UI.

---

## 8. Suggested review questions

1. Is the **AbortSignal** path for `beta.messages.create` reliable for cutting off long runs?
2. Is **assistant + tool_result** message assembly correct for multi-tool_use turns and for Anthropic’s expected ordering?
3. Are there **race conditions** between pause, resume, kill, and `agentRunInFlight`?
4. Does **coordinate space** from screenshots always match **display_width_px / display_height_px** passed into the computer tool on multi-monitor / scaled setups?
5. Should **unsupported tool actions** fail with a structured tool_result instead of throwing inside `execute()`?

---

## 9. Out of scope for this review (unless explicitly requested)

- Product roadmap, HIPAA compliance program, or enterprise deployment hardening.
- Full red-team of prompt injection on arbitrary websites (note: malicious content on screen could influence the model).
- Legal review of Anthropic terms and data processing.

---

## 10. Contact / context

- **Author field:** see `package.json`.
- **Internal prep:** this file was generated to standardize external review; adjust sections as the codebase evolves.

---

*Last updated: generated for external review handoff. Update “Known limitations” when closing review items.*
