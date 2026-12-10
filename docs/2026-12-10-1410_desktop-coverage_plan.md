# Broad macOS desktop coverage

- Date: 2026-12-10 14:10
- Status: in progress (feasibility partial; runtime release blocked); full because display coordinates, desktop input and public tool contracts have broad effects
- Repos: computerise (canonical remote repository: computerise-paseo-plugin)
- Folders: server, shared, docs; runtime packaging only if feasibility evidence requires it
- Files: existing server/engine.ts, server/engine-scripts.ts, server/background-scripts.ts, server/background.ts, server/mcp.ts, server/keys.ts, server/elements.ts, server/script-host.ts, server/plugin.ts and associated tests; shared/contracts.ts, shared/workflows.ts; package.json, paseo-plugin.json, README.md, OVERVIEW.md, CHANGELOG.md. Proposed new test/report paths are named in Parts.
- Subagents: independent research and plan checks; implementation allocation not decided
- Baseline: v0.16.0, ae9412dcd4dd7d58cb24e0d1bb65bb032f278ce1, latest fetched main at planning
- Companion research: [Approaches to broad macOS desktop coverage](2026-12-10-1259_desktop-coverage_research.md)

## Context and problem

Desktop automation needs a way to observe the intended target, perform its required interaction and verify the result across ordinary app/window/display states. Increasing Bypass permission does not add those capabilities. Bypass already skips approvals and ignores saved scope/app blocks, while native capabilities remain separately constrained. [verified: server/mcp.ts:267-274,485-504; server/policy.ts:18-20]

This is a phased product roadmap plus an executable first feasibility milestone, not permission to implement unknown contracts. Later milestones require their own implementation-ready designs after the first milestone resolves platform behavior. No code change, native helper, new permission, release or runtime reload is authorized by publishing this document.

## Goals / Non-goals

**Goal:** broad macOS coverage using public platform interfaces, preserving existing supported workflows and honest results. Cover multiple displays, native/web/canvas controls, window lifecycle, menus/dialogs, richer input, large observations and recoverable app transitions.

**Meaning of coverage:** record three independent outcomes for each scenario: observable, actionable and verified. Discovery alone is not action support. An explicit unsupported result is honest handling, not task completion. Human handoff is tracked separately and never counted as autonomous success.

**Proposed success metric:** at least 95% verified task completion across a frozen 60-scenario ordinary-workflow suite, run five times per supported hardware/OS/input-layout configuration (at least 285 verified runs out of 300). Report both scenario-level and run-level results; do not hide a consistently failing scenario in the aggregate. This is a target, not a measured rate.

**Guardrails:** zero wrong-target input events, zero automatic repeats after uncertain input, zero disclosures after revocation in the finite regression suite, and no existing capability deliberately removed. These are test invariants, not guarantees about all future executions. Any violation blocks release.

**Check date:** initial inventory/feasibility results due 2026-12-14 if work starts 2026-12-11. Rebase dates before starting if that start slips. Full-release schedule is not committed; each candidate is measured before release and again seven days after its actual release date, recorded by the implementer.

**Non-goals:** Windows/Linux or mobile host control; private window-server interfaces; permission-database changes; kernel/virtual-device drivers; bypassing lock/login or protected-content controls; credential recovery; universal success in every app; background pointer control asserted without evidence; arbitrary app scripts/shell as a new tool; unrelated UI redesign; new audio/video recording product. System UI remains in scope where normal public permissions permit interaction, using disposable fixtures or manual verification rather than real sensitive transactions.

## What is true today

| Owner | Current behavior / assumption | Evidence |
| --- | --- | --- |
| Transport and caller binding | Loopback tool server authenticates tokens and binds the seat to an agent before dispatch | server/mcp.ts:686-706,1174-1200; server/tokens.ts:17-38 |
| Mode, human withdrawal and concurrency | Stop/Off/pause, operation epochs, one-agent lease and serialized actions are shared owners | server/mcp.ts:249-281,401-431,515-550; server/policy.ts:45-123 |
| Display geometry | Status reports one display; bounds reject negative or off-main-display coordinates | server/engine.ts:47-54,103-107; server/engine-scripts.ts:27-49 |
| Pointer targeting | Hit test uses global point converted to Cocoa coordinates; native checks compare owner/pid before events | server/engine-scripts.ts:57-78,108-114 |
| Pointer primitives | Move/click/scroll and fixed left-button 20-step drag; no arbitrary held input lifecycle | server/engine-scripts.ts:116-137; server/engine.ts:255-277 |
| Keyboard | Fixed US-layout combinations, Unicode text sent one UTF-16 unit per event pair; bundle/pid checked repeatedly | server/keys.ts; server/engine.ts:280-296; server/engine-scripts.ts:145-184 |
| Capture | Main-display capture/zoom plus exact selected window capture; screenshot metadata lacks coordinate origin/observation binding | server/engine.ts:45,195-205,334-352 |
| Window discovery | Background discovery filters on-screen layer-zero windows; app-only discovery lists regular apps with no on-screen window | server/background-scripts.ts:110-126; server/engine-scripts.ts:225-241 |
| Background controls | Exact window/process launch identity, bounded traversal, secure-field redaction and explicit advertised action support | server/background.ts:4-7; server/background-scripts.ts:3-67,129-160 |
| Observation lifecycle | Background observations expire after 120 seconds; revocation invalidates them | server/mcp.ts:225-257 |
| Data/contracts | Settings, scopes, recipes and modes already persist; runtime-only observations and captures must not become durable by accident | shared/contracts.ts:13-34; shared/workflows.ts:4-27; server/mcp.ts:225-257 |
| Native bridge | Fixed JXA scripts, validated JSON, one long-lived process; timeout/interrupt rejects running and queued work | server/engine.ts:142-157; server/script-host.ts:29-33,65-71,117-128 |

Changed-path assumptions for later implementation: screenshot-to-click assumes the same coordinate space (main-display bound today); selected-window actions assume a unique frame match (background-scripts.ts:9-13); key input assumes foreground process is the receiver (engine-scripts.ts:153-158), not exact window; element numbers assume the fresh signature still matches (background-scripts.ts:30-39); read-to-act assumes unchanged epoch/lease (mcp.ts:401-411). A cross-display observation identity and a general capture-to-input transform are **nothing found** in current schemas; new contracts must own them rather than scatter conversions across tools.

```text
Agent -- authenticated boundary --> shared policy and one-agent lease
                                --> fixed native engine
                                     | main-display capture and foreground input
                                     | exact-window accessibility actions
                                --> state verification --> agent/model provider
```

## Options considered

| Aspect | Layered extension (proposed) | Immediate native rewrite | Foreground-first subset |
| --- | --- | --- | --- |
| Mechanism | Add missing primitives and explicit execution context; helper only if needed | Replace the whole native bridge before capability expansion | Expand main foreground path, defer background breadth |
| Fit | Preserve existing shared policy, tests, capture and accessibility operations | Must reproduce existing lifecycle/permissions/parity | Reuses existing global input path |
| What it gives up | Incremental delivery, more adapters | Small blast radius and rapid rollback | Non-disruptive user coexistence and background coverage |
| Effort, assumption | 20-35 engineering days, including 2-day feasibility gate | 30-50 engineering days | 7-12 engineering days for narrower scope |
| Risk/cost | Medium/high native integration; no priced infrastructure claim | High packaging/signing/permission-identity cost | Medium focus disruption and scope constraints |
| Failure conditions | Silent foreground escalation or unproved native compatibility | Helper startup/permission attribution or missing parity | Cannot complete tasks without foreground access |
| Undo | Retain old tools and schemas; remove new capability advertisement | Keep both engines until parity proven | Old defaults remain |
| Evidence | Existing separate engine and policy boundaries above; official sources in research | Same existing breadth establishes parity cost, no rewrite necessity verified | Existing pointer/keyboard paths above |
| Completeness | 8/10 planning coverage | 8/10 intended scope, lower implementation confidence | 6/10 narrower coverage |

RECOMMENDATION: layered extension because it adds capability at the engine while preserving existing permission ownership. Scores are planning judgments, not runtime measurements. The existing engine already handles fixed input, bounded reads, privacy masking, cancellation and process identity; replacing it before testing missing primitives is not justified.

## Decision

- [proposed] Keep the current policy pipeline as the single authorization owner. No adapter independently grants access or silently changes an action from background to foreground.
- [proposed] Define capabilities per target, requested action and execution context, not a global “supports everything” switch. Distinguish unavailable permission, unsupported operation, stale target, target busy, accepted input, verified result and unknown effect.
- [proposed] Add display/global/window/image coordinate transforms in one owner, with observation generation and explicit origin/scale. Do not silently reinterpret old coordinate arguments.
- [proposed] Prefer accessibility actions when they satisfy the request; offer an explicitly requested foreground path for canvas/drag/keys when permitted. If the caller requires background-only behavior, return unsupported instead of taking focus. Bypass skips approval cards, not declared execution-context intent.
- [proposed] Keep capture backend, helper choice, OS floor and new public schemas undecided until the feasibility report. If a helper is needed, a separate proposed architecture decision must cover packaging, signing, permission attribution, protocol validation, cancellation and rollback before adoption.
- [decided for this document] Planning deliverable only. Publish no runtime release for a documentation-only change. Runtime implementation needs a reviewed detailed increment, not this roadmap alone.

## Cost and scope

Initial feasibility milestone: maximum two engineering days (16 working hours), no shipped native helper or public contract change. Roadmap assumption: 20-35 engineering days, including test fixtures, compatibility measurement and documentation; no reliable project history supports a tighter estimate. Re-estimate after trials. Stop expansion at 35 days rather than omit release gates; defer performance polish and uncommon gesture variants first, never target correctness or Stop.

Blast radius: capture, coordinates, discovery, native input, policy integration, tool schemas, versioned agent guidance and packaging if a helper is introduced. Existing settings and managed plugin data remain untouched in the feasibility milestone. New observations are ephemeral. No existing public API is removed. Rollback remains release-by-release rather than migrating every caller at once.

## Design

### Target behavior

```text
Authenticated request -> current mode / Stop / lease
                     -> target + display observation <-- new
                     -> supported requested execution context <-- new
                          | exact accessibility operation
                          | explicitly authorized foreground operation
                          | unsupported / manual requirement
                     -> validate target immediately before input
                     -> one input attempt -> bounded outcome verification <-- changed
```

Context: the user controls Stop and target scope; the agent requests operations; the plugin mediates host desktop access; screenshots/text can reach the agent's model provider. Containers: existing plugin server owns policy; existing script host owns fixed native calls; proposed capture/OCR adapter is added only after feasibility. No network service is proposed.

### Coverage tracks and observable outcomes

| Track | Proposed outcome | First proof required |
| --- | --- | --- |
| Capability and result contracts | Explain whether the exact request can observe/act/verify without silently widening context | Native and endpoint tests for supported, unavailable, stale, unauthorized and unknown-effect cases |
| Displays | Capture and act on each active display, including negative origins, rotation and mixed scales | Display/image-to-global round-trip tests plus real dual-display target fixture |
| Window lifecycle | Discover eligible minimized/hidden/off-desktop windows, restore/raise/focus exact target when explicitly requested | Two same-app windows; minimize, hide, move desktop, close/relaunch; verify target and report unknown state honestly |
| Visual observation | Read text in sparse/canvas trees using local optical character recognition (OCR), which reads text from pixels | Synthetic labeled image fixtures, coordinates/confidence, duplicate labels and masked-region tests |
| Input | Variable drag paths/buttons/modifiers/durations, pixel/line scroll, layout-aware shortcuts and correct Unicode | Disposable drawing/text fixture records input/result; verify no held key/button remains on cancel |
| Large/virtualized trees | Scoped subtree reads and meaningful continuation, not merely larger global limits | Over-2000-node and recycled-row fixtures; no accidental first-match action |
| Menus and transient UI | Target sheets, context menus, menu-bar items and popovers using fresh identity | Fixture creates/disposes a transient UI during approval; stale target refuses |
| Routing and verification | Pick supported mechanism, wait on observable state, never repeat an uncertain mutation | Faults before/after native acceptance, app hangs, double request and cancellation tests |

No named new tool, schema field or source module above is an existing API. Exact names and limits are outputs of later detailed designs. This roadmap does not instruct an implementer to invent those contracts while writing code.

### Feasibility trial specification

Use only disposable native/web fixtures, synthetic text/images and scratch documents. No real credential entry, outbound messages or app data changes. Existing server/test-background-fixture.swift and server/background.live.test.ts provide a native starting point; server/input-boundary.test.ts and server/engine.live.test.ts provide input boundaries. New fixture/report paths are explicitly proposed in Parts.

For every row, record OS version/build, architecture, displays/origins/scales, input layout, app/runtime version, permission state, mechanism, timestamps, intended/actual target, capture freshness, foreground/pointer before/after and accepted/verified outcome. Record unsupported and setup failure separately. Run each applicable case five times from reset state; no retries counted as first-attempt success. Limit any single operation to 30 seconds during trials; forcibly end a hung fixture and record unknown effect, never resume its input.

| Trial | Minimum cases | Selection/pass rule |
| --- | --- | --- |
| Display geometry | Primary; secondary right/left/above; mixed scale; rotated; disconnect after observation | Synthetic transforms exact within 1 logical point; real target receives expected input in every applicable trial; stale topology never routes to replacement display |
| Capture | Selected display/window; occluded; minimized; other desktop; hidden app; protected/unavailable fixture | Compare unique changing fixture counter with image; report stale/black/denied distinctly. Capture failure never returns a broader image. Minimized/off-desktop freshness remains unsupported unless observed |
| Accessibility/action | Native button, editable text, browser DOM control, canvas without accessibility action | Advertised actions verified; unavailable action reports unsupported with zero foreground change under background-only intent |
| Focus/lifecycle | Two same-app windows; modal sheet; full-screen window; app relaunch; user changes focus | Exact target observed before input; replacement or ambiguous target refuses; restoring focus afterward is best-effort and never overrides new human activity |
| Keyboard/text | US and one non-US layout; composition input method; supplementary Unicode; combining text; long text | Exact expected fixture content or explicit unsupported result; input-layout transition invalidates old shortcut planning |
| Gestures/cancel | Modified drag, right drag, long press, pixel scroll; Stop and client cancellation during each | Expected fixture result; cancellation stops further input and releases any owned held state; no queued input resumes |
| Visual/tree | Duplicate labels, sparse canvas, multiple languages, virtualized list, oversized tree | No automatic ambiguous-target click; OCR boxes map to the observed image only; missing nodes remain incomplete, not absent |
| Concurrency/failure | Two agents; mode downgrade during capture/input; app timeout after acceptance; helper/host termination | Outsider cannot use another observation; no revoked result disclosure; accepted-but-unknown input is never repeated |

The two-day gate prioritizes geometry/capture, lifecycle and one case from each remaining row. Unrun variants remain explicit blockers to the matching capability claim, not silently dropped tests. This is feasibility evidence, not the full 60-scenario release suite.

**Bridge/helper decision:** keep the current bridge for a primitive only if five reset runs produce correct validated results with bounded startup/timeout/cancellation and no policy bypass. If it cannot robustly invoke a required public API, permit at most a four-hour isolated native prototype within the 16-hour budget. Propose a narrow helper only if it proves an improvement and permission attribution/packaging/interrupt behavior are demonstrated. Otherwise mark that primitive unresolved and stop its implementation. A capture success never qualifies an input primitive. Do not select a helper merely because one unexamined bridge attempt failed.

**Background-event decision:** per-process event posting is a trial candidate only. No universal background key/canvas promise follows from an API signature. Support is per mechanism/app class only after target-result and no-focus/no-pointer-disruption trials. Foreground path remains the broad-coverage alternative when the user permits focus changes.

### Contracts and migration

| Item | Today | Proposed after detailed design | Status / compatibility |
| --- | --- | --- | --- |
| Existing foreground coordinate tools | Main-display logical points | Preserve omitted-argument meaning; add explicit display/observation targeting or separate additive tools | Same defaults; additive form proposed |
| Existing background actions | Never take foreground as fallback | Preserve background-only contract | Same |
| Mode/scopes/Stop | Shared policy owner | All new adapters use same owner | Same |
| Capture result metadata | Width/height only at engine level | Origin, scale, display/target and observation binding | Additive; schema/old-client behavior needs detailed design |
| New capability/result contract | No general contract | Explain support and accepted/verified/unknown result | New; not specified for implementation yet |
| Persistent settings | Current schemas | No change in feasibility; later opt-in behavior needs versioned migration if required | Same now; any later change is gated |
| Native packaging/OS floor | Fixed JXA and existing commands | Retain unless trial justifies helper/floor change | Unknown, explicitly not authorized |

### Design checklist

1. Safe defaults: no automatic foreground escalation, global recording or unrestricted limits. Future optional targets keep old defaults; invalid/empty targets refuse. Missing OS capability returns unavailable.
2. Contracts: additive first; retain legacy behavior and migration table above. Recreate/reopen agents to obtain new tool definitions only under the verified host lifecycle contract in a later increment.
3. Quality: proposed p95 metadata/capability response under 2 seconds on idle fixtures; first screenshot/large-tree operation bounded by 10 seconds as an initial target. Measure at least 20 runs before claiming latency; tune after feasibility, no guessed benchmark.
4. Reliability: 95% verified benchmark target; any target-safety invariant failure blocks rollout. No new durable user data; storage recovery objective n/a for feasibility.
5. Threat model: below.
6. Views: context/container descriptions and diagrams above; no new service until helper decision.
7. Observability: metadata-only mechanism, context, latency and outcome; never typed text, screenshot bytes or OCR content in audit. Failures visible in tool results and local diagnostics; one wrong-target/revoked-disclosure incident triggers withdrawal of the new capability and rollback.
8. Accessibility/data: no visual UI changes planned initially. Existing redaction/app restrictions remain outside Bypass. OCR must process the already authorized/masked capture, not independently inspect broader pixels. Returned OCR text reaches the provider; memory-only bounded observation retention, cleared on revoke. Any later UI needs the design playbook and an accessibility review.
9. Experiments: no live A/B rollout. Fixture trials specified above.
10. Prerequisites: second display, non-US layout/input method, supported OS test machines, native compiler for fixtures, permission grants and disposable representative apps. Maintainer supplies test environments; implementer records exact availability. Missing equipment means capability remains unverified.
11. Edge cases: negative coordinates, topology changes, 0/empty targets, NaN/overflow, duplicate labels, stale/recycled windows, pid reuse, unreadable/partial trees, huge images, blocked content, hangs, interrupted gestures, nonactivating panels and concurrent user input. Validate at owning boundary; do not widen limits or add sleeps to suppress them.
12. Leverage: walk capture->coordinate click, window read->accessibility edit, app open->key, menu->dialog, canvas->drag and wait->verify through every new contract before implementation.
13. Margins: two-day feasibility budget and explicit timeouts above are assumptions. Keep existing request/image/text bounds until measurement justifies bounded alternatives. No “unlimited” values.
14. Growth: implement additional mechanisms only for measured unsupported scenario classes. Add observed failures to the frozen next-version matrix, never remove them from a reported denominator.

### Threat model

| Boundary / risk | Mitigation | Proof |
| --- | --- | --- |
| Agent spoofs target/another agent's observation | Authenticate caller, bind observation to agent/epoch/launch identity and coordinate topology | Two-agent endpoint tests for each new read/action path |
| Capture/OCR sees outside allowed scope | Apply policy before capture and after completion; OCR only authorized pixels | Masked fixture and mode-downgrade disclosure tests |
| Stale pixels or same-app window receives input | Fresh window/control/geometry validation, explicit foreground context | Same-app two-window, popup/overlay and restart fixtures |
| App/native timeout hides an accepted mutation | Distinguish accepted from verified/unknown; no automatic retry | Timeout immediately after effect; assert one mutation |
| Helper/host hangs or crashes with held input | Bounded protocol, operation ownership, release owned state and revoke queued work | Crash/cancel fixture, no stuck keys/buttons |
| Unbounded image/tree work denies Stop responsiveness | Size/time bounds and independent revocation path | Oversized tree/image test while Stop is issued |
| Screen content attempts to change tool intent | Treat pixels/text as untrusted task data; no instruction-derived context escalation | Fixture text cannot change caller, scope or execution context |

## Risks and mitigations

| Risk | Likelihood / impact | Mitigation and detection |
| --- | --- | --- |
| Cross-display transform has wrong origin/scale (nothing found owner today) | High / wrong target | One conversion owner; property tests and real mixed-scale fixture |
| Capture metadata not bound to input observation (nothing found today) | High / stale target | Agent/target/topology generation and post-wait validation |
| Off-desktop/minimized capture is stale or unavailable | Medium / false state | Changing-counter trial; unsupported result rather than invented success |
| Helper gets different permission attribution | Medium / deployment failure | Dedicated attribution trial; no helper adoption before packaging review |
| Foreground transition interrupts human work | High / user disruption | Caller-declared context, current human-activity check and no silent escalation |
| Accessibility timeout occurs after input | Medium / duplicate effect | One-shot action and unknown-result handling |
| Universal phrasing inflates measured coverage | High / false claim | Frozen denominators, separate observed/actionable/verified and manual counts |
| Estimate wrong | High / scope overrun | Re-estimate after 16-hour trial, maintain release gates |

## Acceptance criteria

- Given a supported secondary display, when an observed target is clicked, then the fixture verifies the intended target within 1 logical point; changing topology invalidates that observation.
- Given two windows of one app, when an exact window is selected and explicit foreground access is permitted, then input reaches that window or refuses before posting; bundle identity alone is insufficient.
- Given a minimized/other-desktop window, when discovery or capture runs, then availability/freshness is measured independently from actionability; no inferred support is advertised.
- Given a background-only request and unsupported accessibility action, when routing runs, then no activation, pointer movement or global input occurs.
- Given a canvas image, when OCR returns text, then boxes are linked to that authorized observation and duplicate candidates do not choose an action automatically.
- Given a layout change or composition input, when typing/shortcuts run, then exact fixture output is verified or the unsupported case is explicit; no silent US-layout reinterpretation.
- Given a gesture interrupted by Stop/cancellation, then no remaining event is sent and all owned held state is released without resuming queued input.
- Given a native timeout after acceptance, when the tool reports the result, then it states unknown effect and sends no second mutation.
- Given an observation revoked during capture/OCR/readback, then no newly restricted state is returned.
- Given a partial/virtualized tree, when a selector finds no visible match, then the system reports incomplete/unknown rather than proving absence.
- Given a release candidate, when the frozen 60-scenario suite runs five times per supported configuration, then completion/latency and all failures are reported against fixed denominators; guardrail failure blocks release.
- Given a planning-only publication, then runtime version, dependencies, managed installation and registry artifact pin remain unchanged.

## Rollout and rollback

This document is not a runtime rollout. First approve and execute the isolated feasibility milestone; publish its report even if incomplete. Do not turn unverified roadmap milestones into a giant implementation commit.

For each later increment: baseline existing tests; red/green new behavior; unit/boundary/endpoint checks; disposable native fixture; representative compatibility runs; detailed design and fresh-reader check; opt-in local sandbox use; then release decision. No administrative bypass of failing release gates. Capture privacy and cancellation tests are mandatory before any new backend becomes default.

Keep old tool defaults and current engine operational until parity is demonstrated. New capabilities advertise availability only after local startup checks. Remove temporary rollout gates only after the per-configuration benchmark passes and no guardrail violation occurs during the seven-day check. If any new capability sends input to a wrong target, returns revoked data, leaves held state or repeats uncertain input, stop that capability and return to the last tested release. v0.16.0 is the initial rollback baseline, not a promise that later stored formats can always downgrade; every increment must document its own data compatibility.

No production environment changes. Repository commit/PR publication of the plan is separate from a plugin artifact release. Retain fixture reports and planning sources. Delete scratch resources only by exact fixture-owned identity; never close unrelated user windows or clean broad directories.

## Parts

### File ownership

| Path | Operation | Responsibility |
| --- | --- | --- |
| docs/2026-12-10-1259_desktop-coverage_research.md | create | Architecture evidence and alternatives |
| docs/2026-12-10-1410_desktop-coverage_plan.md | create | This roadmap, gates and outcomes |
| docs/desktop-coverage-feasibility.md | proposed new | Trial setup, raw per-case results, mechanism decision and unresolved cases |
| docs/desktop-coverage-matrix.md | proposed new | Frozen 60-scenario definitions and versioned measurements |
| server/test-background-fixture.swift, server/background.live.test.ts | later change | Existing native fixture and contract checks |
| server/test-desktop-fixture.swift, server/test-desktop-fixture.html, server/desktop-coverage.live.test.ts | proposed new | Disposable native/web fixture and opt-in trials |
| server/engine.ts, server/engine-scripts.ts, server/background-scripts.ts, server/background.ts, server/keys.ts | later change | Engine primitives and native validation |
| server/mcp.ts, server/elements.ts, server/plugin.ts | later change | Policy-mediated tools, observations and guidance |
| shared/contracts.ts, shared/workflows.ts | later change if justified | Additive typed contracts; no schema invention in feasibility |
| server/script-host.ts, package.json, paseo-plugin.json | conditional later change | Native helper integration only after decision and review |
| Existing corresponding *.test.ts, README.md, OVERVIEW.md, CHANGELOG.md | later change | Regression, capabilities, limits and release records |

### Feasibility and baseline (executable after approval, maximum 16 hours)

- [x] Record baseline version/OS/display/input-layout/permission state in the proposed feasibility report. Run existing suite and typecheck. Done: exact commands, counts and enabled/skipped native suites recorded in docs/desktop-coverage-feasibility.md and docs/desktop-coverage-evidence.json.
- [ ] Define the 60 ordinary-workflow scenarios before measuring: 10 displays/capture, 10 window lifecycle, 10 native/accessibility controls, 10 browser/canvas/transient UI, 10 text/keyboard/gestures, 10 verification/recovery/user coexistence. Each has reset, expected outcome, timeout, allowed context and classification. Guardrail fault-injection cases are an additional suite, not part of the success denominator. Progress: 60 scenario definitions recorded in docs/desktop-coverage-matrix.md; fixture-specific benchmark implementation remains incomplete.
- [ ] Extend disposable fixtures only enough to exercise the trial table; no product tool/schema/settings changes. Done: fixture records intended target, actual input and changing visual counter; scratch resources are identified exactly.
- [ ] Execute five reset runs per applicable priority trial and report unsupported/missing equipment/unknown effects. Run the four-hour maximum helper prototype only if bridge evidence justifies it. Done: mechanism recommendation follows the specified gate, with raw results and no unsupported compatibility claim.
- [ ] Write the next increment's detailed design, proposed contracts/limits and architecture decision only where needed. Done: independent review can implement it without choosing architecture; unresolved trials block only their matching capabilities.

### Displays and coordinate observations (roadmap, 3-5 days assumed)

- [ ] Specify compatible display and observation contracts from feasibility; one transform owner, topology invalidation, masking and legacy defaults. Done: reviewed design and contract tests before code.
- [ ] Implement display enumeration, explicit selected-display capture/zoom and cross-display hit testing/input. Done: synthetic round trips, negative-origin/rotation/disconnect cases and real mixed-scale fixture pass with existing privacy behavior unchanged.

### Window discovery and lifecycle (roadmap, 3-5 days assumed)

- [ ] Design and implement broader discovery plus explicit restore/raise/focus operations, including app launch identity and transient/modal targets. Done: same-app multiwindow and restart tests prove exact targeting; unavailable Spaces/minimized behavior is explicit.
- [ ] Keep background-only paths nonactivating; surface foreground requirement without performing it. Done: no-focus/no-pointer assertions pass on each advertised background operation.

### Visual observation and bounded navigation (roadmap, 3-5 days assumed)

- [ ] Add authorized capture-bound OCR and targeted subtree/continuation reads using the mechanism selected by trials. Done: language/duplicate/masked/oversized/virtualized fixtures produce correctly bounded observations with no automatic ambiguous action.
- [ ] Add read-only wait conditions for visual/window readiness, separate from action retry. Done: delayed transition verifies without repeating input, unknown partial observations never prove absence.

### Rich input and explicit routing (roadmap, 5-8 days assumed)

- [ ] Design and implement bounded gestures, scroll units, layout-aware shortcuts and Unicode composition behavior; prefer complete gesture requests over unbounded externally held keys. Done: exact fixture results, declared limits and cancel/crash cleanup pass.
- [ ] Add explicit execution-context routing and structured accepted/verified/unknown reporting through shared policy. Done: background-only never escalates, Ask approves required foreground transitions, Bypass skips cards but retains declared intent and revocation, timeout-after-effect sends one mutation only.

### Compatibility, release readiness and maintenance (roadmap, 4-10 days assumed)

- [ ] Freeze supported OS/hardware/app/runtime/layout matrix based on available public API and trial evidence. Done: no claimed configuration lacks tests; unknown configurations are labeled experimental/unverified, not supported.
- [ ] Run 60 scenarios five times per supported configuration and extra guardrail suite; report every failure and latency distribution. Done: target and guardrails pass, existing capabilities regressions absent, final independent review complete.
- [ ] Write accurate setup/capability/permission/limits docs and per-increment rollback, then request release approval. Done: public claims map to evidence, no universal-success claim and no runtime release from documentation-only changes.

Milestones depend on feasibility. Display/window work may be split only after the observation contract is settled; visual/routing work depends on those contracts. No parallel source edits are assumed by this plan. Later milestone budgets overlap some verification and are ranges; the 20-35 day total is a planning assumption, not their independent sum or a delivery promise.

## Independent check

Independent, present as is; 0 blocking, 0 must-verify, 0 notes. All 13 plan rubric criteria passed against the source, companion research and selected official documentation/SDK declarations. The check confirmed the frozen benchmark denominator, bounded feasibility milestone, preserved policy ownership and explicit prohibition on treating later roadmap contracts as implementation authorization. No runtime trials or compatibility guarantees were claimed. No edits required.

## Changes made

Initial planning publication changed no runtime code. Subsequent feasibility increment adds a synthetic image fixture, five opt-in recognition tests, the 60-scenario definitions, a partial findings report and durable original test evidence. Synthetic OCR succeeded in five fresh-process probes and five final test cases; deliberate text mismatch failed all five cases. Default suite: 466 passed, 19 optional native cases not enabled; typechecks passed. Existing background live test failed with pointerChanged=true during accepted range editing; cause unresolved. Only one display available. No runtime implementation, version/dependency change, plugin reload or registry artifact update is justified by this partial result. Remaining milestone checkboxes stay open.

## Open questions

No question blocks publishing this roadmap. Before implementing beyond feasibility, resolve through measured trials and explicit detailed-design approval: native bridge versus narrow helper, minimum supported macOS/hardware matrix, exact additive tool/result contracts, layout support, capture freshness off-desktop/minimized, and app-class support for process-posted background events. Until resolved, these remain unknown rather than defaulting to optimistic implementation.

## Continued implementation status

Development branch adds display-aware capture/global point validation with immutable topology checks; physical secondary-display proof remains unavailable. Native primary capture dimensions and generated negative-origin scaled-mask pixels passed. Explicit manage_window uses current policy/approval/scope/human-activity checks and retained exact AX references; disposable two-window minimize/restore isolation passed. Current-layout direct printable shortcut resolution is opt-in and read-only native resolution passed; composition and real alternate-layout key delivery remain unverified.

Bounded gesture expansion is blocked and its attempted implementation was removed before publication. Independent review proved that requested button state was not sufficient ownership for forced release, native timeout/exit bypassed cleanup, per-segment timing was wrong and sample-only bounds missed narrow gaps. Continuous segment validation fixes the independent gap class, but held-state lifecycle needs a new verified protocol. Do not mark gesture or composition tasks done.

The 60-scenario matrix remains unexecuted. New benchmark accounting tests require 300 unique evidenced runs per configuration and do not count missing/blocked/unsupported/human-assisted outcomes as verified. These accounting tests are not scenario executions. No benchmark rate or universal coverage is claimed. Historical pointer movement remains unattributed, including a fresh observed pointer-change failure before lifecycle testing; isolated lifecycle success does not resolve it.

Final safe-source review found no remaining blockers and independently ran 380 selected synthetic tests. Parent final default suite passed 536 tests with 31 optional native cases not enabled; typechecks passed. Three read-only native display/mask/layout cases and one two-window minimize/restore fixture passed separately. This justifies preserving the safe development increment, not marking the overall roadmap done or publishing a broad-coverage release. The blocked gesture ownership protocol, composition handling, physical display matrix and full benchmark remain explicit unfinished tasks.
