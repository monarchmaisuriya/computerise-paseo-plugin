# Background scroll, hover and drag

- Date: 2026-12-23 14:05
- Status: done; light, because the three tools are new, off by default behind their own setting, add no stored data beyond one defaulted setting, and are undone by releasing the previous version
- Repos: computerise   Folders: server, shared, client, docs   Files: listed under Parts
- Subagents: none

## Task brief (confirmed)

1. **Goal:** agents can scroll, hover and drag in a background window, as `click_window` clicks there, without changing the front app or moving the pointer.
2. **Problem:** a background window with no scroll control refuses scrolling, and hover and drag are not offered (README "Background native windows": "Canvas clicks, hover, drag … are not supported by this path").
3. **Done means:** tools `scroll_window`, `hover_window`, `drag_window`; each off until a new setting **Background gestures** (default off, separate from Background clicks); each refuses without a fresh `read_window` of that window, when the window moved or changed, when a point is outside the window or on a password field, during a system prompt, while Escape is held, and while the user is active in that app; a drag stays inside one window and always sends a button-up when interrupted after its button-down; after each action the front app and pointer are checked unchanged; Ask mode shows an approval card; the audit log records it; unit tests cover each refusal; a live test on a covered TextEdit window shows a background scroll and a drag taking effect with the front app and pointer unchanged; `npm test` and the type check pass; README and CHANGELOG updated.
4. **In scope:** `server/background-scripts.ts`, `server/engine.ts`, `server/mcp.ts`, `server/plugin.ts`, `shared/contracts.ts`, `client/settings-screen.tsx`, their tests, a new live test, README, CHANGELOG, version files. **Out of scope:** drags between windows, minimized windows and other Spaces, an on-screen pointer marker, changes to `click_window` or `type_window` behavior, any native helper.
5. **Constraints:** fixed JavaScript for Automation programs only; no new dependency; no formatting changes; version 0.25.0; Part 1 is a trial that stops the run if events are ignored.
6. **Approved actions:**
   - [ ] Merge the PR from `feat/background-gestures` into `main` of `monarchmaisuriya/computerise-paseo-plugin`.
   - [ ] Tag `v0.25.0` on that merge commit and publish its GitHub release.
   - [ ] `paseo plugin update computerise --ref v0.25.0`.
   - [ ] In `~/Experiment/paseo-plugin-registry-0202`: branch `update/computerise-0250` from `upstream/main`, commit, push to the fork, open a PR to `getpaseo/plugins`.
7. **Decisions from the brief:** three tools (not one); a separate setting `backgroundGestures`; drags inside one window only; no worktree, branch `feat/background-gestures` in the main checkout.

## Context and problem

Agents that work while M keeps using the Mac use the window tools (`read_window`, `act_window`, `type_window`, `click_window`). Scrolling works only on controls that expose an accessibility scroll action, and hovering (menus that open on hover, tooltips) and dragging (sliders, canvas selection, reordering) are impossible in the background. The function needed: deliver a wheel, move or drag gesture to one window of one app at a window-local point, with the same safety checks a background click has.

## Goals / Non-goals

- Goals: the three tools in the brief, with the listed refusals and checks.
- Non-goals: drags between windows or apps; minimized windows; other Spaces; a visible pointer marker; changing the foreground `scroll`/`drag` tools.
- metrics: n/a, a local plugin tool with no telemetry; success is the live test.

## What is true today

- `click_window` resolves the target in `server/mcp.ts:1057-1076`: refuses when `backgroundClicks` is off, requires a fresh read (`requireFreshBackground`, `server/mcp.ts:263-270`, 120-second expiry), checks the point against the window size and that the window is unchanged, and after the act throws when the front app or pointer changed.
- The engine sends `{ kind: "click", … }` to the background script (`server/engine.ts:261-264`).
- The script (`server/background-scripts.ts:121-129`) re-checks the window against a live list, refuses while the user is active in the app (`userActive`, `:445-450`) or a system prompt is up (`requireNoPrompt`), then `postClickToWindow` (`:76-96`) checks the point, hit-tests with `AXUIElementCopyElementAtPosition` (`elementAt`, `:329-336`) that it lands on the observed window and not a password field, sends the key-window records (`makeKeyWindow`, `:311-327`), and posts the events with `postClick` (`:338-352`), which sets fields 1, 51, 91, 92 and `CGEventSetWindowLocation` and calls `CGEventPostToPid`. Escape and prompts are re-checked before each click.
- The undocumented calls are bound by `clickCallsSupported` (`:295-309`).
- The foreground scroll uses line units (`LINE_UNITS = 1`, `server/engine-scripts.ts:120`) and `SCROLL_TICK` per direction (`server/engine.ts:112`), up to `LIMITS.scrollAmount` = 20 ticks (`server/engine.ts:23`).
- Trial result (Part 1, run 2026-12-23 against a TextEdit window behind 1Password): a wheel event built with `CGEventCreateScrollWheelEvent2`, given the same window fields and posted with `CGEventPostToPid`, moved the vertical scroll bar from 0.0206 to 0.0310 with no key-window records; a left down, ten left-dragged events and a left up at window-local points selected text (selection `0:0` -> `368:127`), front app unchanged, pointer unchanged. So events posted to the process from JXA take effect. A drag starting on the window edge region did nothing; it must start on a control.

Assumptions on the changed path: `elementAt` returns the hit window for any point a gesture uses (`:329-336`, verified for clicks); `nothing found` for whether hover alone changes anything observable in TextEdit, so the live test covers scroll and drag only.

## Design

- **Setting:** `backgroundGestures: z.boolean().default(false)` in `shared/contracts.ts`, beside `backgroundClicks`; a switch "Let agents scroll, hover and drag in background windows" in a new settings section **Background gestures**. Existing saved settings parse with the default (zod default), so no migration or version bump of the settings is needed.
- **Tools (server/mcp.ts):** registered like `click_window`, `kind: "action"`, `background: true`, `backgroundTool` names the tool for the panel.
  - `scroll_window { pid, window_id, x, y, direction: up|down|left|right, amount?: 1..20 (default 3) }`
  - `hover_window { pid, window_id, x, y }`
  - `drag_window { pid, window_id, from: [x, y], to: [x, y] }`
  - target: refuse when the setting is off ("Background gestures are off. Turn on 'Background gestures' in Computerise settings"), require a fresh read, refuse points outside the window size, refuse a changed window; describe for the approval card: `scroll down 3 at 10,20 in background window 7 of TextEdit`, `hover at …`, `drag from a,b to c,d in background window …`; after the act, throw when foreground or pointer changed, as `click_window` does.
- **Engine (server/engine.ts):** `backgroundGesture(state, gesture)` where gesture is `{ type: "scroll", point, dx, dy, ticks } | { type: "hover", point } | { type: "drag", from, to }`, validated (ticks 1..20 via `requireIntIn`), sends `{ kind: "gesture", …, promptOwners }`.
- **Script (server/background-scripts.ts):** in `runBackground`, `kind === 'gesture'` runs the same live-window, user-active and prompt checks as `click`, then `postGestureToWindow`:
  - every point inside the window size, `clickCallsSupported()` true, and every point's `elementAt` on the observed window root and not a password field (for a drag, both ends);
  - scroll: for each tick, check Escape and prompt, then `native.postScroll(pid, windowId, screen, local, dy, dx)` (line units, the same window fields);
  - hover: one `native.postMouse(pid, windowId, 5 /* moved */, screen, local, 0)`;
  - drag: `makeKeyWindow` first (as clicks need it for button events), left down, 10 left-dragged steps, left up; Escape and prompt are checked before each step; when a check stops it after the down, it posts the left up at the last point and reports `dragging stopped after N of 10 steps` (input already sent, no `[no-input]` marker);
  - returns `{ accepted, foregroundChanged, pointerChanged }` like clicks.
  - `postClick` is refactored to call a shared `postMouse`, with no behavior change.
- **Agent guidance (server/plugin.ts):** one line naming the three tools, the setting, and "if refused for that, tell the user instead of falling back to foreground tools".
- Empty or invalid input: zod rejects out-of-range values before anything runs. Retries: none; the result reports the outcome. Timeouts: the script host's timeout; a drag killed mid-way may leave the app thinking the button is held, as noted for clicks. Concurrency: the one-agent lease applies as for every action. Design checklist item 1 (security): same gate as `click_window`, plus its own default-off setting; no model text reaches script source.

## Acceptance criteria

- Given Background gestures is off, when any of the three tools is called in any mode, then it is refused and nothing is posted.
- Given it is on and the window was read, when `scroll_window` is called, then the script posts `amount` wheel events at the window-local point to that process.
- Given a drag, when Escape is held after the button-down, then a button-up is posted and the result says how many steps ran.
- Given a point outside the window, on another window or on a password field, then nothing is posted.
- Given Ask mode, then an approval card describes the gesture, and denial posts nothing.
- Given the live test, then TextEdit's scroll bar moves and a drag selects text while the front app and pointer stay the same.

## Parts

| Path | Change | Why |
| --- | --- | --- |
| shared/contracts.ts | change | setting |
| client/settings-screen.tsx | change | switch |
| server/background-scripts.ts | change | gesture program and native posting |
| server/engine.ts | change | `backgroundGesture` |
| server/mcp.ts | change | three tools |
| server/plugin.ts | change | agent guidance |
| server/test-engine.ts, server/*.test.ts | change | tests |
| server/gestures-window.live.test.ts, package.json | create/change | live test and its script |
| README.md, CHANGELOG.md, package.json, package-lock.json, server/version.ts | change | docs and 0.25.0 |

### Part 1: trial
- [x] Scroll and drag posted to a background TextEdit process take effect (see What is true today).

### Part 2: script and engine
- [x] `kind: "gesture"` with the checks above; unit tests in `server/background.test.ts` for each refusal, the drag button-up on Escape, and the posted events. Done: `npx vitest run server/background.test.ts server/engine.test.ts` passes.

### Part 3: tools, setting, guidance
- [x] Setting, switch, three tools, plugin guidance; tests in `server/mcp.test.ts` (off refuses, sends, needs read, outside window, Ask card). Done: `npm test` and `npm run typecheck` pass.

### Part 4: live test, docs, release
- [x] `npm run test:gestures-window-live` passes; README, CHANGELOG, version 0.25.0; then the approved actions.

## Independent check

independent, present as is, 2 must-verify applied not re-checked.

- Verdicts: pass on goal fidelity, current-system accuracy, scope, architecture, sequencing, verification, decision readiness, quality targets, cost; n/a user and outcome; violations on completeness, failure and recovery, feasibility, first-pass readability.
- must-verify, edits not listed (`TOOL_NAMES` at `server/mcp.ts:29`, its copy in `server/plugin.test.ts:16`, the `backgroundTool` type at `server/mcp.ts:136`, a window-local point schema instead of `pair`): fix; all applied. Applied, not re-checked.
- must-verify, no time budget for long scrolls: fix; prompts are checked before the first event and every fifth, and the script timeout grows 150 ms per step. Live: a 20-step scroll took 542 ms. Applied, not re-checked.
- note, `server/policy.test.ts:125-132` compares the whole settings object: fix; updated.
- note, button-up gap when the script is killed: fix; stated in README limits.
- note, status out of date and long sentence: decline for the sentence (record section); status updated.

## Changes made

- Part 1: trial passed, 2026-12-23.
- Part 2: `kind: "gesture"` in the background program with shared `postMouse`, `postScroll`, `addWindowFields`; `backgroundGesture` in the engine.
- Part 3: setting `backgroundGestures`, switch, three tools, agent guidance; `npm test` 676 passed, type check clean.
- Part 4: live test passes 3 of 3; README, CHANGELOG, 0.25.0.
- Decision log: drag points use `z.array(number).length(2)` because a zod tuple produced an invalid JSON Schema for MCP (`server/mcp.test.ts:1299`); scroll default 3 lines; prompts checked every fifth event (as typing checks every tenth) to keep long gestures inside the timeout.

## Open questions

None.
