# Bounded foreground gesture requests

- Status: blocked (native held-input ownership protocol unresolved); full because pointer input behavior expands
- Scope: existing engine pointer methods/fixed script, MCP drag/click/scroll schemas, boundary/engine/endpoint tests and docs; no new dependency or persistence

## Context and problem

Drag is fixed left-button linear motion; scroll is line-only; click cannot intentionally hold. These are engine primitive limits, not Bypass policy restrictions. [verified: server/engine-scripts.ts:138-156; server/mcp.ts drag/click/scroll registrations]

## Goals / Non-goals

Add compatible optional button/modifiers/duration_ms/path to drag, hold_ms to click and unit to scroll. Preserve omitted defaults. Each request completes/releases its own gesture, with maximum 5-second hold/duration and 100 path points. No separate indefinite button_down/key_down commands. Guardrail: target/layout checks before first event, no silent retry, release event in native finally for script errors. Host-kill cleanup remains a separate unresolved validation requirement; do not claim guaranteed held-state cleanup until proven. Check on increment completion, no universal gesture claim.

## What is true today

Pointer script posts global events and checks planned owners/layout. ScriptHost interruption kills native process and rejects queued work; native finally cannot run after SIGKILL. [verified: server/engine-scripts.ts pointer; server/script-host.ts:117-128]. This is the primary risk for held input, not solved by a superficial finally alone.

## Options considered

| Aspect | Complete bounded gestures | Externally held input commands |
| --- | --- | --- |
| Mechanism | One request validates and releases full path | Separate down/move/up operations |
| Fit | Existing action serialization/cancellation | New persistent input ownership state |
| Cost/risk | Assumption one day; interrupt cleanup proof required | Larger state machine and stuck-state risk |
| Failure | Partial gesture may occur; explicit unknown | Lost client can leave held state |
| Completeness | 8/10 after cleanup proof | 5/10 without dedicated lifecycle |

RECOMMENDATION: bounded complete gestures, with host-kill cleanup explicitly implemented/tested before release.

## Decision

[decided] Drag optional path is intermediate global points, at most 100; endpoints remain required and policy-approved. Validate path against active display rectangles and sample segments, no path through gaps. Native interpolates each segment at bounded cadence, uses selected button event types (left/right/other), modifiers and requested duration; old 20-step linear default unchanged.

[decided] Click optional hold_ms integer 0..5000; hold allowed only count=1 to avoid ambiguous repeats. Scroll unit enum line/pixel defaults line, pixel cap 2000. Existing call schemas remain valid. All target owner/layout checks retained. Native finally releases matching button after script exceptions. Model receives accepted input, not asserted task completion.

[proposed before release] Engine owns active gesture cleanup state while pointer native work is running. On interrupt, release only its owned button/modifier state through a fixed cleanup action after interrupting original script; no broader key reset and no pointer movement. It must not start queued input or override human pointer. Tests inject interruption after down and prove exactly one matching release. If cleanup cannot be proved, keep duration/hold gestures development-only, do not publish as robust cancellation.

## Cost and scope

One day assumed; cleanup has real risk and may require smaller follow-up. No network/settings/data migration. Blast radius existing pointer path only; preserve defaults and policy. Undo additive options without touching saved data. Defer complex path smoothing or extra keys, never cleanup proof.

## Design

Validate options before native calls. Reuse modifierFlags and button mapping. Native post function holds matching state and releases in finally. No retries after partial effect. Cancellation must stop original operation, release engine-owned state and reject result. Empty/invalid/oversized paths and nonfinite points refuse before input. Concurrency uses existing exclusive action queue/lease, and cleanup cannot become a bypass action available to callers. CGScrollEventUnit pixel=0/line=1 from installed SDK and official documentation, cross-check before use. No UI or new tool name. Metadata audit only.

## Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Held button on host termination | Engine-owned exact cleanup, injected post-down cancellation test, no release until verified |
| Different app under intermediate point | Validate intended path targets explicitly, no hidden cross-app path policy bypass |
| Long gesture blocks Stop | Bounded events and host interrupt, exact cleanup |
| Duration treated as task success | Keep input-sent/unknown wording and readback |

## Acceptance criteria

- Given omitted new options, existing pointer event sequences remain unchanged.
- Given right/modifier/path drag, exact button/flags/path are posted and matching release occurs once.
- Given invalid hold/count, path/coordinates or duration, zero native input occurs.
- Given pixel scroll, native pixel units are used; line default unchanged.
- Given script error after down, matching up occurs; given host interruption, fixed cleanup releases only owned state and no queued mutation resumes.

## Rollout and rollback

Boundary tests and engine/endpoint validation first. Native disposable drawing fixture only with no recent human input. Full suite/typecheck, cleanup proof and independent review before runtime release. This plan does not authorize ignoring a failed cleanup test. Prior v0.17.0 remains rollback baseline.

## Parts

| Files | Operation | Why |
| --- | --- | --- |
| engine.ts/engine-scripts.ts | change | Validated bounded gesture primitives and cleanup |
| mcp.ts and existing tests | change | Additive arguments and policy-target regressions |
| input-boundary.test.ts | change | Exact event sequence and error/cancel release |
| README.md/plugin.ts | change | Limits, intent and unknown effects |

- [ ] Add validation/event tests and implement options. Done: defaults and expanded cases pass.
- [ ] Prove engine-owned interrupt cleanup. Done: release after post-down interruption, no queued input.
- [ ] Native fixture/full suite/typecheck/review. Done: exact evidence, no hidden verification gap.

## Independent check

Pending.

## Changes made

None.

The attempted gesture implementation was removed before publication. Independent review found four valid blockers: requested button was treated as owned before native down, native timeout/host exit bypassed cleanup, per-segment timing distorted duration, and fixed sampling missed narrow display gaps. Continuous segment coverage now fixes the independent display-gap class. Timing/down-finally improvements were experimental only and removed with gesture implementation. Tests showed forced cleanup could send a release without a confirmed down; no safe ownership guarantee follows from that arrangement. A killed native process and release action need a single lifecycle owner or a confirmed native state protocol before held gestures can ship. Original changes were retained in a session scratch diff for diagnosis, not merged. Existing gesture defaults remain unchanged and are not described as universal or robust against every interruption.

## Open questions

Host-kill held-state cleanup must be designed and proven before release. Active-layout shortcut mapping/composition and full compatibility matrix remain separate unfinished tasks.
