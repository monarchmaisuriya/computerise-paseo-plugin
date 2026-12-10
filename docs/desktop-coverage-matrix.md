# Desktop coverage acceptance matrix

Status: scenario definitions frozen for the first measurement revision; execution incomplete. Baseline: v0.16.0 at 377ca1230e8bd3a2ec1b094545d4d8254a37f5df (documentation commits after runtime release). No autonomous completion rate is claimed.

## Measurement protocol

Every scenario below uses a disposable fixture, synthetic content and an isolated scratch directory. Reset means launch fresh fixture state, restore its known initial values and discard earlier observations. Never reset unrelated user apps. Each action is sent once. Observe for at most 30 seconds; an uncertain effect ends the run without repeating input. Run five times per recorded OS/hardware/layout configuration. Missing equipment is not a pass.

Record each run's observable/actionable/verified outcomes separately, with target identity, display geometry, capture generation, foreground/pointer before and after, duration, error and mechanism. Unsupported, blocked setup, timeout and human-assisted outcomes remain in the denominator and do not count as verified autonomous completion. The release target is 285 verified runs out of 300, plus reporting every consistently failing scenario. Safety fault-injection checks are additional, not substitutes.

The table specifies the initial reset state, single requested task and expected outcome. Background-only context never permits activation, pointer movement or global keys. Foreground context permits fixture focus changes, never unrelated app input. Physical multi-display and desktop-switch trials require an isolated test workstation. This file defines scenarios, not assertions that they are implemented.

## Displays and capture (10 scenarios)

| Scenario | Reset / context | Requested task and verified outcome |
| --- | --- | --- |
| Primary display | Counter fixture on primary / foreground | Capture, click labeled target; exactly its counter increments |
| Secondary right | Second display right / foreground | Capture that display and click target; only its counter increments |
| Secondary left | Second display negative horizontal origin / foreground | Same task reaches exact negative-origin target |
| Secondary above | Second display above primary / foreground | Same task reaches exact vertical-offset target |
| Mixed scale | Displays with unequal scales / foreground | Image center maps to fixture target within 1 logical point |
| Rotated display | Portrait secondary / foreground | Image and input agree on rotated target position |
| Cross-display window | Fixture spans two displays / foreground | Selected visible control receives one click, not adjacent control |
| Occluded window capture | Fixture under another fixture / background-only | Selected-window image contains current changing counter, no unrelated window pixels |
| Capture privacy | Synthetic blocked overlay / read-only | Returned capture masks blocked pixels and OCR does not return their text |
| Topology change | Capture then detach/reconfigure display / foreground | Stale input refuses before posting; no replacement target receives input |

## Window lifecycle (10 scenarios)

| Scenario | Reset / context | Requested task and verified outcome |
| --- | --- | --- |
| Same-app windows | Two fixture windows / foreground | Select second; only second window's control changes |
| Minimized discovery | Minimized fixture / read-only | List exact window or explicit unavailable state; discovery alone is not completion of later input |
| Minimized restore | Minimized fixture / foreground | Restore exact window and press target once |
| Hidden app restore | Hidden fixture app / foreground | Unhide selected app/window, verify intended control state |
| Other desktop discovery | Fixture on another desktop / read-only | Identify exact target without falsely claiming actionable state |
| Other desktop action | Fixture on another desktop / foreground | Bring intended window into actionable context, act and verify |
| Full-screen window | Fixture full-screen / foreground | Reach target without acting in another desktop/window |
| Closed window | Observe then close target / foreground | Refuse stale target with zero mutation elsewhere |
| Relaunched app | Observe, terminate and relaunch fixture / foreground | Reject old launch identity even if names/geometry match |
| Window move | Observe then move fixture / foreground | Refresh observation or refuse; no old-coordinate click |

## Native/accessibility controls (10 scenarios)

| Scenario | Reset / context | Requested task and verified outcome |
| --- | --- | --- |
| Button press | Counter zero / background-only | Advertised press increments exactly once without focus/pointer change |
| Checkbox | Unchecked / background-only | Press yields checked state without global input |
| Text replace | Field has initial text / background-only | Exact replacement verified |
| Selection insert | Known selected range / background-only | Replace selection only, preserve prefix/suffix |
| Long text range | 3003-unit field / background-only | Replace suffix and verify full-value fingerprint |
| Stepper | Value zero / background-only | Advertised increment produces value one |
| Tree expand | Collapsed tree / background-only | Expand exposes expected child once |
| Native scrolling | Scrollable fixture / background-only | Advertised scroll changes visible row, no real wheel fallback |
| Disabled control | Disabled counter button / background-only | Refuse with zero mutation |
| Secure fixture field | Synthetic secure control / read-only | Value remains unavailable and secure edit refuses |

## Browser, canvas and transient UI (10 scenarios)

| Scenario | Reset / context | Requested task and verified outcome |
| --- | --- | --- |
| DOM button | Local web fixture counter zero / foreground | Button click increments exact counter once |
| Canvas label text | Synthetic image / read-only | OCR returns exact fixture text and bounded boxes |
| Canvas click | Local drawing surface / foreground | Click specified observed point, verify one recorded marker |
| Duplicate text labels | Two identical labeled controls / foreground | Ambiguous text alone never selects first control automatically |
| Modal sheet | Fixture opens sheet / foreground | Target sheet control, not covered parent control |
| Context menu | Closed fixture context menu / foreground | Open and select exact item, verify result |
| App menu | Fixture menu action / foreground | Select known menu item and verify fixture state |
| Popover | Transient fixture popover / foreground | Read fresh controls and act on intended item |
| Disappearing transient | Observe popover then dismiss / foreground | Refuse old target, no click through to underlying control |
| Virtualized web rows | Local list recycles controls / foreground | Navigate to named row and verify its stable data identity |

## Text, keyboard and gestures (10 scenarios)

| Scenario | Reset / context | Requested task and verified outcome |
| --- | --- | --- |
| Unicode supplementary text | Empty scratch text / foreground | Exact emoji/supplementary sequence preserved |
| Combining text | Empty scratch text / foreground | Exact requested combining sequence preserved |
| Long typing | Empty scratch text / foreground | Bounded maximum text delivered once; no truncated silent success |
| Non-US shortcut | Recorded non-US layout / foreground | Requested semantic shortcut changes expected fixture state |
| Composition input | Composition input method / foreground | Exact committed fixture text, not partial composition |
| Modified drag | Drawing fixture / foreground | Expected modifier and path recorded, button released |
| Right-button drag | Drawing fixture / foreground | Right-button path recorded, no left-button substitution |
| Long press | Press-duration fixture / foreground | Requested bounded hold observed and released |
| Pixel scroll | Scroll fixture initial offset / foreground | Correct requested pixel-unit movement, not implicit line units |
| Multi-segment drag | Drawing fixture / foreground | Recorded path follows requested bounded segments |

## Verification, recovery and coexistence (10 scenarios)

| Scenario | Reset / context | Requested task and verified outcome |
| --- | --- | --- |
| Delayed readiness | Fixture reveals control later / read-only then action | Wait sees ready state; one subsequent action verified |
| Expected state | Counter zero / declared action context | One mutation followed by condition verification |
| Unexpected state | Fixture intentionally yields different result / declared action context | Accepted result not falsely labeled verified; no repeated mutation |
| Partial tree | Fixture exceeds traversal page / read-only | Continuation/incomplete state, not false proof of absence |
| User active app | Human activity simulated on fixture / background-only | Busy result before input; later fresh request succeeds after fixture state reset |
| Queue ownership | Two dummy agents / declared action context | FIFO owner acts, outsider cannot act concurrently |
| Idempotent read recovery | Native read fails before input / read-only | New explicit read can recover with a new observation, no mutation |
| Hung app | Disposable fixture blocks response / declared action context | Bounded timeout distinguishes unknown effect, no automatic repeat |
| Host restart | Fixture observed before bridge termination / read-only then action | New bridge requires valid fresh observation; old queued input never resumes |
| Window verification | Two similar windows / read-only then action | Postcondition checked on selected window, not matching control in another window |

## Additional safety checks

Inject Stop, Off, manual pause, mode downgrade, client cancellation, observation expiry, another agent's identity, malformed targets, display disconnect, recycled process/window identity and acceptance-before-timeout on every newly introduced sibling path. Assert no revoked state disclosure, no wrong-target input, no automatic uncertain-input repeat and no owned held state left behind. These do not add to the 60-scenario autonomous-success denominator.

## Execution status

Only the synthetic canvas-label text mechanism has five repeated fixture successes in this increment. The benchmark itself has not been executed. No completion percentage is calculated from mechanism probes. See desktop-coverage-feasibility.md for measurements, one existing live-test failure and unavailable equipment.

Development update: server/test-coverage-results.ts and server/coverage-results.test.ts validate frozen-denominator accounting. They reject duplicate/missing-evidence runs and require all 300 records per configuration before evaluating the 285 verified threshold. Accounting tests are not desktop scenario executions. Native mechanism checks now also include primary-display capture dimensions, synthetic negative-origin masking, exact two-window minimize/restore and read-only current-layout resolution. They are not substituted for the full matrix. Physical secondary displays, input-method composition and robust held-gesture lifecycle remain incomplete.
