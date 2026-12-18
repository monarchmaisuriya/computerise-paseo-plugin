# Parity with AX Computer Use

- Date: 2026-12-18 15:39
- Status: shipped in 0.21.0 and 0.22.0; full, because it changes input safety checks, the block list, and adds a tool that sends keyboard input to a background app
- Repos: computerise (main at 1f20175, v0.20.0)   Folders: server, shared, client, docs
- Files: shared/blocks.ts, server/policy.ts, server/background-scripts.ts, server/background.ts, server/engine-scripts.ts, server/engine.ts, server/mcp.ts, server/plugin.ts, shared/workflows.ts, README.md, CHANGELOG.md, tests named in Parts
- Subagents: none
- Reference: shinelinxx/paseo-ax-computer-use at fea140a (MIT), registry record plugins/shinelinxx/ax-computer-use.json, review status passed. Read-only copy in the session temp folder.

## Context and problem

**Who:** agents driving the Mac through Computerise, and the person sharing it.

**Ask:** match the features of the AX Computer Use plugin where Computerise lacks them, without weakening Computerise's approvals, lease, block list, Stop or Bypass rules.

**What AX Computer Use has** `[verified: inventory of native/ax-helper.swift, server/agent-tools.ts, server/security.ts]`:

- 5 tools: `ax_list_apps`, `ax_snapshot`, `ax_action`, `ax_screenshot`, `ax_virtual_input`.
- A Swift helper compiled on install, using private functions (`_AXUIElementGetWindow`, SkyLight `SLPSPostEventRecordTo`, `CGEventSetWindowLocation`) (ax-helper.swift:9, 2617-2688).
- A broad block list of terminals, password managers and authentication agents (security.ts:3-75).
- Typing into a focused password field is refused (ax-helper.swift:2897-2906).
- Background keyboard and pointer input posted to a process with `CGEvent.postToPid` (ax-helper.swift:3196-3421).
- An emergency stop that polls the physical Escape key and large mouse moves (ax-helper.swift:2884-2895).
- Actions `scroll-to-visible`, `cancel`, `pick` and `focus-element` (ax-helper.swift:2168 and the `ax_action` type list).
- `AXEnhancedUserInterface` wake for Chromium and Electron and for sparse windows (ax-helper.swift:1627-1691).
- Per-action `changedFields` and `staticTextsDelta` (ax-helper.swift:2220-2283).
- No approvals, modes or rate limits.

## Feature map

| AX Computer Use | Computerise 0.20.0 | Verdict |
| --- | --- | --- |
| `ax_list_apps` with blocked status | `list_windows` lists apps elsewhere and counts blocked ones (server/mcp.ts) | have |
| `ax_snapshot` with path cache and identity check | `read_window` plus a fresh-observation check, 120 s expiry (server/mcp.ts `requireFreshBackground`) | have |
| Snapshot and screenshot before act, 120 s | Observation required and expires after 120 s; foreground pointer needs a screenshot first | have |
| `ax_screenshot` of a covered window | `preview_window` uses `screencapture -l`, which captures one window by id (server/engine.ts) | have |
| Secure field values redacted, `set-value` refused | Same (background-scripts.ts `secure`) | have |
| Typing refused while a password field has focus | Not checked for foreground `type` / `key` | **gap A** |
| Block list: 17 terminals, 16 password managers, 7 auth agents | 5 terminals, 4 password managers, 6 prompt owners; exact-case match | **gap B** |
| Escape key and mouse-shake emergency stop | Corner failsafe, Stop, per-agent pause, idle check | **gap C** (Escape only) |
| `ax_virtual_input` keyboard to a background process | Background input only through accessibility actions | **gap D** (keyboard only) |
| `scroll-to-visible`, `cancel`, `pick`, `focus-element` | Not offered | **gap E** |
| Wake by `AXEnhancedUserInterface` | Wake by `AXManualAccessibility` only; Chrome reports it unsupported | **gap F** |
| `changedFields` after an action | Full state after the action, no per-control diff | **gap G** |
| Virtual pointer clicks to a background process | `click_window` (0.23.0), behind the Background clicks setting | added: needs `CGEventSetWindowLocation` and the `SLPSPostEventRecordTo` key-window records; see docs/2026-12-18-2301_click-window_plan.md |
| Virtual cursor overlay window | none | do not add (a window drawn over the user's screen; no safety value) |
| Focus recovery by activating the previous app | Refuses when focus or pointer changed | do not add (activating apps is the focus change Computerise refuses) |
| Name-keyword blocking | Bundle id plus enclosing apps | do not add (names are easy to spoof and to collide with) |
| Swift helper | JXA only | do not add (constraint: no compiled helper) |

## Probes (read-only or on a scratch TextEdit file)

| Question | Result | Evidence |
| --- | --- | --- |
| Can JXA post keys to a background process with a public call? | Yes. `CGEventPostToPid` with a private-state source typed "Hi" into a background TextEdit window. Front app stayed Chrome, pointer did not move. | probe-pid.js `key` run, 2026-12-18 |
| Does that keyboard input change the hardware idle clock Computerise reads? | No: seconds since last key stayed 336.6 before and after | probe-pid.js `idle` run |
| Can JXA click a background window with `CGEventPostToPid`, without private calls? | No: TextEdit's selection did not change | probe-pid.js `click` run |
| Can JXA read the physical Escape key? | Yes: `CGEventSourceKeyState(1, 53)` returns a boolean | osascript, 2026-12-18 |
| Is `AXEnhancedUserInterface` settable on Chrome, where `AXManualAccessibility` is not? | Yes (code 0, settable) | osascript on pid 62519 |
| Bundle ids of `loginwindow` and `authorizationhost` | `com.apple.loginwindow`, `com.apple.authorizationhost` | PlistBuddy on each bundle |
| Do either own on-screen windows in normal use? | No windows were on screen | CGWindowList probe |

## Decision

- **A [decided] Refuse foreground typing and key presses while the front app's focused control is a password field, outside Bypass.** The keyboard script checks `AXFocusedUIElement` (role or subrole `AXSecureTextField`) before the first unit and every tenth after it. The engine passes `allowSecureField: true` only in Bypass. Bypass already promises unrestricted access, and its description says only "values stay redacted". A refused check is a `[no-input]` refusal before the first key. Mid-text, it stops and counts what was typed.
- **B [decided] Extend the built-in block list, and make the built-in match ignore case.**
  - Terminals are added at `no-input` and password managers at `no-view`, with bundle ids from the reference list (security.ts:3-75).
  - `com.apple.loginwindow` and `com.apple.authorizationhost` join `SYSTEM_PROMPT_OWNERS` and the block list.
  - The reference stores ids in lower case and real apps use mixed case (for example `dev.warp.Warp-Stable`). So built-in ids are compared without case. User-added ids keep exact matching, because changing that would change saved settings.
  - Ids for apps not installed here are `[unverified on this Mac]`. A wrong id blocks nothing, and the case-blind match removes the main cause of misses.
  - `com.apple.coreauthui` and `com.apple.AuthKitUI` are not added. No process with those ids was found: AuthKitUI is a framework.
- **C [decided] Physical Escape stops input.** The keyboard and pointer scripts, and the background act path, read `CGEventSourceKeyState(1, 53)` before each event. If it is down, input stops with "You pressed Escape; input stopped". Before the first event this is a `[no-input]` refusal. Computerise's own Escape key presses do not trip it, because the check runs before each press, after the previous release. Mouse-shake is not added: foreground pointer tools move the real pointer on purpose.
- **D [decided] New tool `type_window`.** It sends text or a key combination to a background window's focused control with `CGEventPostToPid`.
  - The target is an element number from the latest `read_window` of that window.
  - Right before posting, the script checks four things:
    - the app's `AXFocusedWindow` is that window;
    - its `AXFocusedUIElement` equals the element;
    - the element is not secure;
    - the prompt guard and Escape check pass.
  - The idle check and window identity checks of `act_window` apply.
  - It is an `action` spec, so Ask mode asks, it is rate limited and audited, and its outcome is reported.
  - Global shortcuts (Command, Control or Option) always ask, as with `key`.
  - Pointer clicks are not added (probe shows they need private calls).
- **E [decided] New `act_window` actions:** `scroll_to_visible` (`AXScrollToVisible`), `cancel` (`AXCancel`) and `pick` (`AXPick`) when the control lists them, and `focus` (set `AXFocused` true when settable). They are added to `workflowActionSchema`, so recipes and `act_control` get them too.
- **F [decided] Wake falls back to `AXEnhancedUserInterface`** when `AXManualAccessibility` is not settable. It stays opt-in, and the result names which attribute was set. VoiceOver sets the same attribute. It can affect window animations in some apps `[unverified]`, which is one more reason to keep it opt-in.
- **G [decided] `act_window` reports what changed on the acted control:** value, label, enabled, expanded, or gone. It compares the control before the action with the same control (same role, identifier and label) in the read after it. This is computed in TypeScript from reads that already happen.

## Cost and scope

- **Effort:** about 1 to 2 days (assumption, based on 0.20.0, which shipped 7 parts in one session).
- **Cut first:** G, then F.
- **Blast radius:**
  - The keyboard and pointer scripts (A, C).
  - `blockLevel` (B).
  - The background script (C, D, E, F).
  - `act_window` results (G).
  - One new tool in `TOOL_NAMES` (D).
- **Undo:** reinstall 0.20.0. No stored data changes. User block lists are untouched.

## Risks and mitigations

| Risk | Likelihood | Impact | Mitigation | How noticed |
| --- | --- | --- | --- | --- |
| A legitimate login flow is blocked by A | medium | Agent cannot type a password | Bypass allows it; message says why | Refusal text |
| `CGEventPostToPid` keys reach a different control than observed | low | Wrong field edited | Focused window and element equality checked in the same script, right before posting | Boundary tests |
| A user holding Escape for another reason stops agent input | low | Action aborted | Abort only; nothing else is paused | Refusal text |
| Case-blind match blocks an app with an id that differs only by case | very low | Over-blocking | Only built-in ids | User report |
| A login window left on screen after lock or user switch stops input in every mode | unknown | Agent cannot act until it closes | Refusal names the owner | Refusal text |
| The focused control cannot be read, so a password field is not detected | low | Keys reach a password field | Background `type_window` refuses secure targets from its own read | Not noticed |

## Acceptance criteria

- A1. Given the focused control is a password field and the mode is not Bypass, when `type` or `key` runs, then no key is posted.
- B1. Given `dev.warp.warp-stable` in any case, when `blockLevel` runs outside Bypass, then the result is `no-input`. Given `com.apple.loginwindow`, it is `no-view`.
- C1. Given Escape is down, when typing, keys, pointer or background actions run, then nothing more is posted, and the refusal says Escape.
- D1. Given a background window whose focused element is the observed element, when `type_window` runs, then the text is posted to that pid only. Given the focus is elsewhere or the element is secure, then nothing is posted.
- E1. Given a control that lists `AXScrollToVisible`, when `act_window` runs `scroll_to_visible`, then it performs that action. Given it does not list it, then it is refused.
- F1. Given `AXManualAccessibility` is not settable but `AXEnhancedUserInterface` is, when `wake_web_content` is true, then `AXEnhancedUserInterface` is set once.
- G1. Given a press changes the control's value, when `act_window` returns, then the text names the changed field.

## Parts

1. A and C in the keyboard and pointer scripts, plus engine flags. Tests in `input-boundary.test.ts` and `engine.test.ts`.
2. B: block list and case-blind built-in match. Tests in `policy.test.ts`.
3. C, E and F in the background script. Tests in `background.test.ts`.
4. D: `type_window`. Tests in `background.test.ts` and `mcp.test.ts`.
5. G in `act_window`. Tests in `mcp.test.ts`.
6. Guidance, README, CHANGELOG and version 0.21.0; a live check on TextEdit.

## Independent check

One fresh reader read the diff, this plan and the changed files cold. Result: 0 blocking, 4 must-verify, 6 notes.

- Partial read after an action reported the control as gone: fix, "not found again in the partial read" (server/background.ts `controlChanges`).
- `type_window` read the whole window list before every key, risking the script timeout for long text: fix, prompts checked every tenth key, focus still every key (server/background-scripts.ts `postKeysToWindow`).
- Case-blind matching needed a source: Apple's CFBundleIdentifier reference says "Bundle IDs are case-insensitive" (https://developer.apple.com/documentation/bundleresources/information-property-list/cfbundleidentifier). Contest, no change.
- `com.apple.loginwindow` may own an on-screen window after lock, unlock or user switching, which would stop input in every mode: open. A read-only window list in normal use found none; lock and user-switch states were not probed. Listed under risks.
- The foreground password-field check passes when the focused control cannot be read: decline, deliberate (failing closed blocks apps with no accessibility tree). Listed under risks.
- `allowSecureField` was set before approval: fix, refused if the agent left Bypass while the action waited (server/mcp.ts).
- Panel named `type_window` as `act_window`: fix.
- `type_window` keys use physical US positions only: fix, said in the tool description.
- No engine tests for `backgroundKeys` or the password-field flag: fix (server/engine.test.ts).
- This section was stale: fix.

## Changes made

- 0.21.0: parts 1 to 6 as decided above.
- 0.22.0: point-sized `preview_window` with optional OCR; `read_window` control and text counts with a sparse-window hint; new text named after `act_window`; the review fixes above.
- Live TextEdit check of `type_window`: not recorded.

## Open questions

None. Decisions are recorded above.
