# Features from Background Computer Use worth adding to Computerise

- Date: 2026-12-17 18:51
- Status: presented
- Mode: explore options
- Repos: computerise (main at 270aabe, v0.17.1); reference: w893713584-ai/antigravity-computer-use v1.1.6 at e83a226 (MIT), cloned read-only to /tmp/cub-src   Folders: computerise/server, shared, client
- Question / problem: Which features of the "Background Computer Use" Paseo plugin are missing from Computerise, and which should be added first?
- Constraints: keep Computerise's approvals, lease, block list, Stop switch and Bypass rules unchanged; Computerise runs native code only through `osascript -l JavaScript` (JXA) and ships no signed helper app; no code copied without the MIT notice.
- Answered when: every reference feature is sorted into "have", "partial", "gap" or "do not add", with evidence, and the gaps are ranked.
- Decision it feeds: which features go into the next Computerise plan.   For: Computerise maintainer.   Out of scope: implementation, benchmarking real apps, the reference plugin's install path.

## Options: close the safety and reliability gaps first, leave the video stream and the code sandbox out

- **Bottom line:** Of 16 reference features mapped, Computerise already has 8, has 4 in part, and lacks 4 worth adding. Add, in order: system-dialog guard, Chromium/Electron accessibility switch-on, a one-call "find, reveal, act, verify", and structured outcome fields plus stable sampling. Treat event-tap takeover and live video as a separate, later decision. Confidence: medium; gaps verified in source, but the JXA-only dialog guard and event tap are unverified.
- **Where we are:** both codebases read; no runtime experiment run.
- **Need from M:** pick an option.

### The problem, framed

- What: list the reference plugin's features that Computerise lacks and rank them.
- Why: make Computerise safer and more dependable in background use, without dropping its approval model.
- Who: agents using Computerise; the person sharing the Mac.
- When: no deadline given.
- Where: `server/mcp.ts` (tools), `server/background-scripts.ts` and `server/engine-scripts.ts` (JXA), `server/policy.ts` (stop and failsafe), `shared/blocks.ts` (built-in blocks), `client/panel.tsx` (panel).
- Which: Computerise's JXA engine and its tool pipeline.
- How: inventory both, mark overlap with file evidence, rank the gaps by safety value and fit.
- How much: estimates per option are planning guesses, not measured.

### What must be true

| Fact | Evidence |
| --- | --- |
| Computerise has 26 tools, including `find_control`, `wait_window`, `verify_window`, `act_window`, `read_text_range`, `control_queue`, recipes | [verified: server/mcp.ts:28] strong |
| `act_window` supports `set_value`, `insert_text`, `replace_range`, menu actions and an optional `expected` postcondition; menus are read with `include_menus` | [verified: server/mcp.ts:960, 966-972] strong |
| OCR on screenshots and zooms exists (Apple Vision via JXA) | [verified: server/engine-scripts.ts:420-428] strong |
| Computerise checks seconds since the last human input, but only when the target app is frontmost | [verified: server/background-scripts.ts:224-227] strong |
| Computerise has a corner failsafe, a global Stop and a per-agent user pause | [verified: server/policy.ts:151-165; server/mcp.ts:442] strong |
| After each background action Computerise detects a foreground or pointer change and refuses further work | [verified: server/background-scripts.ts:76; server/mcp.ts:983] strong |
| Computerise states outcome categories in free text ("no input was sent", "Input was sent; the intended effect is not verified", "effect is unknown, read_window before retrying") | [verified: server/mcp.ts:286, 634; server/background-scripts.ts:74] strong |
| Built-in block list exists and does not list SecurityAgent or coreautha | [verified: shared/blocks.ts:6-24] strong |
| Computerise runs native calls only through `osascript -l JavaScript` | [verified: server/script-host.ts:16, 76] strong |
| Panel shows a still screenshot, not a stream | [verified: client/panel.tsx:25] strong |
| No `AXManualAccessibility`, reveal-scroll, event tap, stop hotkey or video stream in Computerise | [verified: grep of server, shared, client returned no files] strong |
| Reference classifies dialog owners by bundle id or process (`com.apple.SecurityAgent`, `com.apple.LocalAuthentication.UIAgent`/`coreautha`) in JXA; its main detector is a Swift helper | [verified: reference src/ax-bridge.mjs:4214-4218; native/DesktopHelper/SecurityPromptMonitor.swift:434-440] strong |
| A JXA check of the frontmost process can detect these dialogs reliably | [unverified: run the owner check through `osascript` while a sudo or TCC prompt is open] |
| A CGEventTap can run inside the long-lived JXA host, and needs Input Monitoring | [unverified: 20-line JXA probe that creates a listen-only tap; Apple `CGEvent.tapCreate` docs not read] |
| Setting `AXManualAccessibility` makes Chromium/Electron expose their trees | [unverified: Apple/Chromium docs not read; reference does it at src/ax-bridge.mjs:840-846; test on one Electron app] |

### Feature map

| Reference feature | Computerise today | Verdict |
| --- | --- | --- |
| `get_app_state`, `query`, `list_apps` | `read_window`, `find_control`, `list_windows` | have |
| `set_value`, `select_text`, `perform_secondary_action` | `act_window` actions, `read_text_range` | have |
| `invoke_menu` | `include_menus` + `act_window` | have |
| `ocr_window` | `ocr: true` on screenshot/zoom | have |
| Stale-ref and same-window checks | observation freshness, exact pid/window_id (server/mcp.ts:249, 972) | have |
| Permission deep links | server/engine.ts:78-79 | have |
| Approvals, block list | Computerise has them; reference has none | have (ahead) |
| Pause AI / Resume AI button | per-agent user pause | have |
| `verify_state` with `stable_samples` | `verify_window`, `wait_window`, single sample | partial |
| Action receipts (`not_sent`/`sent_unknown`, `safeToRetry:false`) | same categories as free text | partial |
| Focus-steal penalty and recovery | detection and refusal, no recovery | partial |
| Human takeover by event tap, stop hotkey | idle check (frontmost only), corner failsafe, Stop | partial |
| Security-dialog guard | none | gap, rank 1 |
| `AXManualAccessibility` for Chromium/Electron | none | gap, rank 2 |
| `act`: find + reveal-scroll + click + required `expect` | three calls; directional scroll only | gap, rank 3 |
| Live H.264 preview per agent | still screenshot | gap, later (needs native helper) |
| Sandboxed JS REPL; Qt special routing; timeline live-link | recipes instead; one app; no live link | do not add |

Rank 4 is the two "partial" upgrades that are small and additive: structured outcome fields beside the existing text, and `stable_samples` on `verify_window`/`wait_window`.

### Options

| | 0. Keep as is | A. Ranks 1-4 | B. A + event-tap takeover | C. B + live preview |
| --- | --- | --- | --- | --- |
| How it works | No change | Add SecurityAgent and coreautha to `BUILT_IN_BLOCKS`, plus a frontmost-process check before global `type`/`key`; set `AXManualAccessibility` on read; composite act tool on existing find/act/verify; structured outcome fields and stable samples | A listen-only tap in the JXA host pauses on real input; a stop hotkey | Native capture and encoder process, streamed into the panel |
| Codebase fit | n/a | Reuses block list, JXA engine and tool pipeline | Depends on JXA tap feasibility; may need a helper | Needs a signed native helper Computerise does not ship |
| What it gives up | Agents can still type into a system password dialog that pops up over a non-blocked app | No live video, no instant takeover | More permissions (Input Monitoring) | Larger install, signing and update work |
| Cost (guess) | 0 | 5-9 engineering days | +4-8 days after a probe | +10-20 days |
| Blast radius / undo | none | Additive fields, block entries, one new tool; easy to undo | Touches the stop path; medium | New process and permission; hard to undo for users |
| Fails when | A dialog appears mid-task | Dialog owners change name in a future macOS [unverified] | Tap blocked without Input Monitoring [unverified] | Helper signing breaks after a macOS update [unverified] |
| Evidence | strong | strong for gaps, weak for JXA-only dialog check | weak | moderate (reference proves it in Swift) |
| Completeness | 5/10 | 7/10 | 8/10 | 9/10 |

### Dropped approaches

- Install the reference plugin beside Computerise: two tool sets on one Mac with no shared lease; it has no approval gate [verified: reference src/mcp-server.mjs:26].
- Port the JS REPL: needs a separate sandboxed Swift runner [verified: reference native/ScriptRunner/strict.sb] and bypasses per-action approvals.

### Recommendation

RECOMMENDATION: A because every item is a verified gap or a small upgrade that reuses existing layers (block list, JXA engine, tool pipeline) with no new permission; run the dialog and event-tap probes first, since they decide rank 1's shape and whether B is cheap.

### Confidence and gaps

- Medium. Gaps rest on greps and reads of both repos; real-app behaviour was not measured.
- Apple documentation for event taps and `AXManualAccessibility` was not read; those claims stay unverified.
- Would change the call: the JXA dialog check failing (rank 1 then needs a helper) or the JXA tap probe working (B becomes cheap).

### Sources

- Background Computer Use plugin page, https://paseo.sh/plugins/w893713584-ai/computer-use-background (fetched 2026-12-17): "Each Paseo agent receives an isolated preview scope".
- antigravity-computer-use v1.1.6, commit e83a226, MIT: src/mcp-server.mjs, src/ax-bridge.mjs, src/security-prompt-guard.mjs, native/DesktopHelper/SecurityPromptMonitor.swift, src/action-receipt.mjs:167-227, src/takeover-controller.mjs:111-160, src/state-verifier.mjs.
- Computerise v0.17.1, commit 270aabe: server/mcp.ts, server/background-scripts.ts, server/engine-scripts.ts, server/policy.ts, server/script-host.ts, shared/blocks.ts, client/panel.tsx, CHANGELOG.md.
- Prior brief: docs/2026-12-04-2225_next-features_research.md (items 1-3 and 5 since shipped per CHANGELOG).

## Method

- Known/unknown: table above.
- Searched: both repos by file listing, tool registration and grep for each mechanism's API names. Reference repo inventoried by one read-only subagent; its key claims re-read at the cited lines.
- Minimum sources: 5 credible, 1 primary (minimal session mode). Met only in part: 4 source groups, both codebases primary; no Apple documentation, so macOS behaviour claims are tagged unverified.
- Time-box: 20 minutes.

## Independent check

Result: present as is, 6 applied not re-checked, 2 must-verify open (as unverified tags).

| Criterion | Verdict |
| --- | --- |
| Question and decision fit, method, evidence handling, recommendation, reproducibility | pass |
| Source quality | violation: fewer than 5 sources, no Apple docs |
| Coverage and alternatives | violation: no keep-as-is option |
| Claim traceability, analysis quality, codebase fit | violation: dialog guard citation, focus-steal verdict, block list and manual pause missed |

Findings and responses (all `fix`, applied in the last allowed round, Applied, not re-checked):

1. must-verify: dialog guard assumed JXA-only; reference uses Swift. Fix: tagged unverified, reshaped onto `BUILT_IN_BLOCKS` plus frontmost check.
2. must-verify: receipts overstated; outcome categories exist as text. Fix: moved to partial, rank 4.
3. note: focus-steal "none" was wrong. Fix: partial.
4. note: manual pause missing, idle check overstated. Fix: both corrected.
5. note: too few sources, no Apple docs. Fix: stated in Method; macOS claims tagged unverified.
6. note: no baseline, "two thirds" uncomputed. Fix: option 0 added; counts given (8 have, 4 partial, 4 gap).
