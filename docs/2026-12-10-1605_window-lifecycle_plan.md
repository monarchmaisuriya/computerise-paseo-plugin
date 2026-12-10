# Explicit exact-window lifecycle operations

- Status: approved for implementation within continuing desktop-coverage task; full because foreground state can change
- Baseline: local display increment 9a240de plus reviewed display fixes
- Scope: server/background.ts, server/background-scripts.ts, server/engine.ts, server/mcp.ts, server/test-engine.ts, server/plugin.test.ts and corresponding tests/docs
- Subagents: independent code check before publication

## Context and problem

Current background discovery uses on-screen layer-zero windows. Minimized/off-desktop windows can be absent, and open_app selects an app rather than an exact window. Keep background controls nonactivating while adding explicit lifecycle control. [verified: server/background-scripts.ts:110-126; server/mcp.ts open_app registration]

## Goals / Non-goals

Add optional include_offscreen to list_windows and explicit manage_window(pid,window_id,action) with restore, minimize and focus. Bind current window/launch identity before approval and recheck before native mutation. Preserve no-fallback background action contract. Success: disposable exact-window minimize/restore native trial and two-window/stale identity endpoint/boundary tests. Guardrail: zero unintended fallback/global keys/pointer posts. Verify at increment completion; no universal other-desktop success claim.

Non-goals: private Spaces APIs, forcibly bypassing application focus refusal, closing windows, arbitrary accessibility action names, automatic mutation retry or restoring focus over new human activity.

## What is true today

BackgroundWindow binds id,pid,instance,bounds; root matching uses unique frame and fails ambiguity. Shared act pipeline checks policy and scope before and after approval. [verified: server/background.ts:4; server/background-scripts.ts:3-13; server/mcp.ts act and selectedWindow]

Native APIs: CGWindowListCopyWindowInfo optionAll exists; AXMinimized is writable where supported; AXMain does not imply key focus; AXRaise is cooperative. Official Apple kAXRaiseAction and NSWindow miniaturize docs, SDK26.5 AXAttributeConstants.h:805-832, CGWindowListOption docs read in this task. Physical other-desktop behavior remains unverified.

## Options considered

| Aspect | Explicit lifecycle tool | Add fallback to act_window |
| --- | --- | --- |
| How | Caller intentionally requests window state/focus change | Unsupported background action activates window |
| Fit | Reuses shared action policy and exact identities | Breaks existing nonactivating contract |
| Cost/risk | Assumption one day; new tool registration/tests | Smaller patch but silent user disruption |
| Failure | App refuses focus, report unverified | Wrong execution context without consent |
| Completeness | 8/10 pending app matrix | 3/10 |

RECOMMENDATION: explicit lifecycle tool because focus-changing intent must not be inferred from background failure.

## Decision

[decided] Keep default window list unchanged. include_offscreen=true uses public all-window inventory and labels observed on-screen state; no claim every minimized window is available. manage_window resolves exact inventory before approval, carries immutable launch/window identity and re-resolves at execution; outside Bypass saved scope/app blocks apply. Lifecycle is an input action, Ask requests approval, Auto/Bypass use current normal policy. Background readback is skipped; result reports accepted and native verified state, not unrelated foreground controls.

[decided] Native lifecycle branch runs before control-tree traversal after unique window root match and current identity/bounds validation. restore sets AXMinimized=false; minimize sets true; focus first restores if needed, sets main when writable, requests AXRaise, then activates that exact process. No pointer/global keys/clipboard, no retries. Any unsupported required action refuses. Partial effect or timeout is unknown and must not automatically resume. Native return includes accepted and verified based on observed minimized state or focused window/root/main + front pid, never mere AX success.

## Cost and scope

Assumption one focused day maximum. No dependencies, stored state or OS floor change. Blast radius new list argument/tool plus reusable native window inventory; defaults unchanged. Undo by not advertising new tool and reverting additive enum/argument; no data repair. Existing agents may require reopen to obtain the new tool. Defers richer layout/gestures, not policy checks.

## Design

New typed WindowOperation internal enum and WindowOperationResult {accepted:true,verified:boolean}. Existing BackgroundWindow gains optional onScreen boolean. Native windows optionally includes offscreen entries. Roots still matched uniquely by geometry; ambiguous/minimized-unmatched windows refuse honestly.

Native trial refinement: visible frame matching cannot identify a minimized AX window by its window-server bounds. Retain the exact reference after a unique visible match, keyed by pid/launch/window ID and bounded to 256 identities per native host. Before reuse require current AXWindows membership via CFEqual and live launch/window inventory. No title fallback or first-window selection. Minimized windows not previously matched can refuse. Lifecycle sends one mutation, then polls state read-only for at most one second; this observes asynchronous state transitions without retrying input. Fixture readiness and animation settling also use bounded read-only observations.

Shared ActionSpec gains an optional lifecycle marker; Target carries lifecycle window/result. Engine.manageWindow uses the existing fixed background script and validated result. Lifecycle target checks requireWindowScope and input block and same window object before execution. New tool has no direct arbitrary script/path. Post-result no automatic foreground state capture. Native interruption remains existing script host; if an earlier state change happened before interrupt report unknown rather than claim rollback.

Safe default: no offscreen inclusion/focus change without argument/action. Compatible addition. Empty/invalid IDs/action fail schema; gone/restarted/moved windows refuse; concurrent agent lease remains; failure does not retry. No new UI. Metadata-only audit. No new persistence, external fetch or experiment. Threats: identity spoof->launch/window check; scope bypass->shared owner; focus escalation->explicit action; partial action->unknown effect; disclosure->existing final epoch checks. Tests map to each. Limits keep existing timeout/window inventory caps; no unlimited work.

## Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Same-app wrong window | Unique root/frame, immutable id/instance, two-window fixtures |
| App claims success but focus differs | Separate accepted/verified state |
| Offscreen inventory unsupported | Explicit unavailable, no app-only identity substitution |
| Partial restore before focus failure | Error states effect may have occurred; no retry |

## Acceptance criteria

- Given normal list_windows, existing discovery behavior is unchanged; explicit inclusion requests all-window candidates with state labels.
- Given Ask manage_window, approval precedes any native mutation; Stop/downgrade/stale launch withdraws it.
- Given saved deny-all scope, manage_window refuses outside Bypass; no unrelated foreground fallback.
- Given exact fixture window, minimize/restore changes only that window and verified reflects readback.
- Given focus refusal/unsupported action, no global pointer/key fallback occurs; partial effect is explicit.

## Rollout and rollback

Boundary and endpoint regressions first; native disposable fixture only while no recent user activity, otherwise defer action validation. Full suite/typecheck and independent review before publication. Source can remain development if native focus verification unavailable. Prior release v0.17.0 rollback; no stored-data migration. Keep broader roadmap tasks open.

## Parts

| Files | Operation | Why |
| --- | --- | --- |
| background.ts/background-scripts.ts, engine.ts | change | Typed lifecycle primitive/native inventory |
| mcp.ts/test-engine.ts/plugin.test.ts | change | Policy-mediated explicit tool and registration |
| background.test.ts/mcp.test.ts/background.live.test.ts | change | Identity/policy/native fixture proof |
| README.md/OVERVIEW.md/plugin.ts | change | Explicit context and limits |

- [x] Native primitive and boundary tests. Done: exact window/partial/unsupported cases pass.
- [x] Endpoint policy/registration tests. Done: Ask/scope/stale/cancellation pass.
- [x] Native fixture, full suite/typecheck and independent check. Done: evidence and gaps recorded.

## Independent check

Pending final code check.

Final focused safe-source review found no remaining blockers after the fixes and independently ran 380 synthetic tests across nine selected files, all passing. This is source/synthetic validation, not cross-app focus or universal desktop certification.

Independent code review identified one blocking lifecycle human-activity omission and one must-verify adapter coverage gap. Fixed the omission in shared execution and immediately before native lifecycle mutation; new tests cover activity arriving during approval and final native activity. Added actual native-adapter boundary tests for partial restore-before-activation failure, accepted-but-unverified timeout without repeat, and stale retained-reference membership. Applied, not re-checked. Exact disposable minimize/restore native case passed. Other-desktop/focus compatibility remains unverified; no broad coverage claim.

## Changes made

None.

Implementation in progress. Boundary/endpoint suites passed 268 tests before retained-reference refinements; typechecks passed. Isolated disposable native minimize/restore passed after enabling the fixture's miniaturizable style, matching a visible window before minimizing, retaining its exact reference and waiting for stable inventory. Earlier fixture failures remain diagnostic evidence, not passed runs. Existing background editing live test again observed pointerChanged=true before lifecycle execution, so that unrelated failure remains unresolved. Final code review and full suite pending.

## Open questions

Other-desktop/minimized inventory and focus compatibility beyond disposable tested app remain unverified until measured. Do not claim complete platform coverage.

Final increment evidence: isolated two-window native fixture passed minimize/restore and other-window isolation. Three read-only native display/layout checks passed. Current combined default suite 530 passed, 31 optional native cases not enabled; typechecks passed. Source review's human-activity and native-adapter findings were addressed, not independently re-checked. No other-desktop or real focus-delivery claim.
