# Background window control

- Date: 2026-12-04 21:02
- Status: in progress (release verification); full because desktop input and model-visible tools change
- Repository: computerise; base 98b0f706676c73707534b1b1f17744d12e83084a
- Subagents: independent plan and implementation checks

## Context and problem

Agents need to operate a selected native app window while another app remains in front and the user's pointer remains untouched. Current actions restore the working app to the foreground before posting global input. [verified: server/mcp.ts:345-357,405-425; server/engine-scripts.ts:98-186]

## Goals / Non-goals

Provide discovery, observation, background button presses, text replacement/insertion, and scrolling through supported accessibility controls. Bind every action to the observed process, window, and element. Keep existing tools unchanged. Preserve modes, approvals, Stop, cancellation, blocks, limits, and exclusive lease.

Success: scratch-app read/press/edit scenarios preserve foreground PID and pointer position. Guardrail: zero calls to activation, cursor movement, global event posting, or arbitrary accessibility actions on the new path. Check during release verification on 2026-12-04.

Non-goals: private window-server calls, event-based drag/hover/key-chord emulation, clipboard mutation, automatic foreground fallback, concurrent controlling agents, and universal support for apps without accessibility controls. Refuse unsupported actions rather than violating background semantics.

## What is true today

The existing JXA host already runs fixed, JSON-argument-only scripts and is interrupted on Stop. [verified: server/script-host.ts:13-16,61-63,117-127]
The engine reads background app accessibility by PID, but snapshots choose the focused window and actions use screen coordinates. [verified: server/engine-scripts.ts:223-282; server/elements.ts:4-6]
The common MCP policy enforces identity, modes, rate limits, lease, approval, and cancellation; action read-back currently observes the foreground. [verified: server/mcp.ts:374-431,521-549]
Block identity includes enclosing application bundles. [verified: server/policy.ts:18-31]

```text
Agent -> authenticated MCP -> existing policy/approval/lease
      -> exact window snapshot <-- new
      -> fixed accessibility action on matching element <-- new
      -> same-window state + foreground/pointer check <-- new
```

Assumptions: accessibility availability differs by application; a supported action can trigger app-authored effects including dialogs. No claim that the plugin can stop an app from activating itself. Report any foreground/pointer change explicitly; never hide it by restoring focus.

## Options considered

| Aspect | Public accessibility operations | Process-targeted synthetic events |
| --- | --- | --- |
| How | Act directly on a revalidated element | Post keys/mouse to an application |
| Existing fit | Reuses JXA, snapshot traversal, script host | Needs window-routing and key-focus mechanics |
| Gives up | Canvas clicks, arbitrary key chords, drag | Public-only implementation and simple failure behavior |
| Risk | Unsupported controls refuse; app may activate itself | Silent delivery to wrong window; private routing dependence |
| Effort | Assumption: 1-2 focused workdays | Assumption: multiple days plus compatibility matrix |
| Evidence | Installed macOS SDK AX attributes/actions; existing snapshot code | Apple CGEventPostToPid contract names only a PID, not an exact window |
| Completeness for exposed feature | 9/10 with explicit unsupported results | 5/10 until window delivery can be proven |

RECOMMENDATION: public accessibility operations because they address exact controls without touching shared hardware input.

## Decision

[decided] Add three typed tools: list_windows, read_window, and act_window (new contracts). Keep all legacy tools. list_windows returns only app/window metadata allowed by view policy. read_window binds a bounded element snapshot to one agent, PID and window ID. act_window allows only press, set_value, insert_text, and four scroll actions; no raw action string or key injection.

[decided] Match a CoreGraphics window to exactly one accessibility window using bounds; ambiguous matches refuse. Read and act use the explicit window ID and process identity (PID plus launch timestamp), never the app's current focus. The observation lasts at most 120 seconds and clears on Stop, mode change, turn end or close. Signature: role, label, value, normalized numeric selection range, exact frame, secure/editable flags, available actions, plus complete window metadata. Identical replacements with identical signatures cannot be distinguished by these public attributes; never claim otherwise. After movement/replacement or changed signature, require a fresh read. Secure fields are neither returned nor edited.

[decided] set_value replaces the field value. insert_text writes AXSelectedText, replacing exactly the observed selection (empty selection inserts at its cursor); refuse when that attribute is not writable. Selection range is part of the signature so a moved cursor requires a fresh observation. Scroll uses only advertised AXScroll directional actions, or AXIncrement/AXDecrement on an AXScrollBar. No simulated wheel/key fallback.

[decided] Use the existing fixed-script host, not a new native compiler dependency. Apple SDK declarations and current JXA bridge behavior are validated in tests/local probes. No data-format migration; background observations are memory-only and clear on permission changes/Stop/close.

## Cost and scope

Estimated 1-2 workdays is an assumption. Budget: two focused workdays maximum; if an operation cannot pass a disposable native-control probe in that budget, omit that operation and document the limit rather than substitute global input. Scope: new server background script/contracts, engine methods, common pipeline background target support, fake-engine contract tests, docs/prompt/version. No unrelated UI redesign. Highest risk is ambiguous AX window matching and stale signatures. Rollback to v0.9.0 removes additive tools without changing saved modes/settings.

## Design

New scripts identify the running process and enclosing bundles. Every state/action rechecks live window ownership, bounds and process identity. Windows closed, minimized, moved, replaced or on another space refuse when absent from visible window metadata. AX traversal has element/deadline bounds and per-process messaging timeout. Snapshots keep secure values null and include editable/available action capability fields.

Existing policy remains the only authorization owner. Background read skips foreground app privacy checks because it never reads that app; instead resolve and check the named window's app before any AX read. Background action has needsWorkingApp false and skips bringForward, foreground before/after snapshots, and coordinate failsafe placement tracking. It still takes the exclusive lease, enforces Stop, modes, approvals, limits, and final cancellation. No screenshot of the foreground is implicitly attached. Return same-window state after action only after renewed view/mode/lease checks.

Validation: positive PID/window/element IDs; text bounded to 2000 UTF-16 units; named action enum; maximum 200 controls and 5-second traversal. Empty replacement text clears a writable field; empty insertion refuses. A different agent has no observation and cannot use another agent's element numbers. Repeat actions always revalidate state; do not auto-retry side effects. Returned acceptance of AXPress is not proof of intent.

Checklist: safe defaults reuse Ask; contracts additive; no persisted migration; reliability tested by refusal matrix; trust boundary remains agent -> authenticated policy -> fixed script -> desktop app; no network/new dependency/config; no A/B experiment; no new telemetry. Personal data only in selected window results and existing model flow; audit redacts both text-bearing actions. Existing panel activity surfaces new tool names. Performance limits unchanged except bounded AX traversal. Future event routing requires a separate exact-window delivery proof.

## Risks and mitigations

| Risk | Impact | Mitigation | Detection |
| --- | --- | --- | --- |
| Same-bounds windows | Wrong target | Refuse ambiguous AX match | Behavioral script test |
| Stale control/window | Wrong action | Recheck process, window metadata, signature and text value before action | Replacement/movement tests |
| App activates on AXPress | Interrupts user | Never activate ourselves; report foreground change, invalidate observation | Before/after status result |
| AX app hangs | Delay | Messaging timeout and script deadline | Timeout tests |
| App lacks AX action | No effect | Explicit unsupported error, no fallback | Unsupported test |
| Missing local Accessibility | Live verification unavailable | Use existing permission boundary; do not grant or evade it | Report exact live limitation |

## Acceptance criteria

- Given a background window, when read, then foreground and pointer do not change and only its allowed controls are returned.
- Given an observed supported control, when acted on, then no activation/global input/pointer function is called.
- Given changed PID/window/signature, when an action executes, then zero AX mutations occur.
- Given Off/Stop/blocked app/canceled call/another lease holder, when background actions are requested, then no mutation occurs.
- Given two agents, when the outsider supplies element IDs without its own read, then input refuses.
- Given Ask, when background input is requested, then plugin approval is required; Bypass skips approval only.
- Given unsupported or secure control, then refuse without event or clipboard fallback.
- Given completed input, then same-window state is returned only if current permissions still allow reading; no unintended foreground text is read.

## Rollout and rollback

Write regression tests before engine changes. Run focused/full tests, typecheck, script syntax/probe, package checks and independent review. Real desktop mutation requires existing macOS permission; never change permission settings automatically. Publish additive minor release only with explicit verification limits. Update local managed Git installation to exact merged commit, verify listener and tools, update original checkout without discarding untracked work, then update existing registry PR. Maintainer approval remains external. Roll back by selecting v0.9.0; new memory-only observations disappear.

## Parts

| File | Operation | Purpose |
| --- | --- | --- |
| server/background-scripts.ts, server/background.ts | Create | Fixed window state/action scripts and typed state |
| server/engine-scripts.ts, server/engine.ts | Change | Register scripts and engine adapters |
| server/mcp.ts, server/plugin.ts, server/test-engine.ts | Change | Tool wiring, shared policy integration, instructions, test boundary |
| server/background.test.ts, server/mcp.test.ts | Create/change | Boundary/policy regression tests |
| README.md, OVERVIEW.md, package.json, package-lock.json, server/version.ts | Change | Feature limits and release metadata |

### Window engine
- [x] Discovery, bounded exact-window read, signature-checked semantic action, before/after focus and pointer observation. Actual engine live test passes for replacement, insertion, press, foreground and pointer checks. Native scrolling is capability-dependent; scratch scrollbar exposes no supported action and is correctly unsupported.

### Tool policy
- [x] Additive discovery/read/action tools through existing policy. Owner/outsider, Ask approval, Stop, direct block, process replacement, stale window and foreground-privacy tests pass; new tools are included in existing Off/Stop/invalid-token/schema checks.

### Release
- [ ] Full suite/typecheck/package/independent review; document live evidence limits; commit/merge/release/local update/registry PR. Done only with exact published revision and local running status recorded.

## Independent check

Independent plan check: one blocking contract finding resolved by defining insertion, signature, process instance and observation lifetime above. Feasibility and release evidence findings resolved by a real scratch AppKit app: window read, AXValue replacement, AXSelectedText insertion and AXPress checkbox mutation passed while foreground PID and pointer stayed unchanged. The native scratch scrollbar exposes no increment action, so scrolling there correctly remains unsupported; simulated advertised-action coverage passes. No promise of universal scrolling.

Threat mapping: token/seat owner check prevents impersonation (outsider endpoint test); immutable per-agent observation and live process/window/signature comparison prevent target tampering (stale/restart tests); view policy and secure-field suppression constrain disclosure (blocked-app and secure tests); fixed action enum and no event/clipboard fallback constrain privilege effects (unsupported-action test); bounded traversal, messaging timeout and call limits constrain exhaustion (existing limits plus script deadline). App-authored activation and irreversible button side effects remain residual risks: report focus/pointer changes, retain Ask default and Bypass warning, no automatic retry.

Verification gate: do not mark the feature validated from simulation alone. Native read/replacement/insertion/press proof is required and has passed using the actual engine and fixed script host. Live scrolling support remains application-dependent and unsupported in the scratch fixture, explicitly documented. All supported operation implementations must preserve no activation/global-event fallback.

Independent implementation review found four stale-state issues. Fixes: truncated values refuse editing; retained target re-described immediately before mutation; insertion requires a normalized selection; observations consumed before attempted mutation, read acceptance bound to abort/original lease turn/revocation generation, and archive cleanup added. Regression tests cover selection movement, unknown selection, uncertain action failure, mode change during read and turn replacement. Final check: 321 automated tests passed, typecheck passed, native background live test passed. Independent re-check confirmed all four findings and archive cleanup resolved, with 321 tests and typecheck passing independently. No remaining blocker in that focused re-check.

## Changes made

Added fixed background accessibility adapter and typed window/element state. Process launch timestamp, exact window metadata, full visible control signature and normalized selection bind actions. Truncated text is read-only. Unsupported actions have no fallback.

Added list_windows, read_window and act_window through existing authenticated policy/approval/lease pipeline. Background state clears on Stop, mode change, turn end and close, expires after 120 seconds, and invalidates before attempted mutation. Read-back checks renewed permissions and returns selected-window data only.

Added reproducible native AppKit test fixture excluded from the shipped package. Live read, replacement, insertion and checkbox press passed with unchanged foreground and pointer. Full suite: 315 passed before final selection regression; final checks recorded in release notes. Typecheck/package/diff checks passed.

## Open questions

No user decision required. Live mutation feasibility depends on already-granted Accessibility, checked without changing it. Unsupported controls remain explicit refusals.
