# Approaches to broad macOS desktop coverage

- Date: 2026-12-10 12:59
- Status: handed to plan
- Mode: explore options
- Repos: computerise. Folders: server, shared; client only if new settings become necessary
- Question / problem: How should Computerise cover ordinary macOS desktop workflows beyond its current main-display and accessibility-action limits?
- Constraints: retain human withdrawal, current mode semantics, current supported behavior and public macOS permission controls; no universal-success claim; planning only
- Answered when: source-backed gap map, comparable approaches and recommendation exist; the companion plan specifies the bounded trial matrix and release criteria
- Decision it feeds: architecture and sequence of the desktop coverage roadmap. For: desktop automation users and maintainers. Out of scope: Windows/Linux implementations, app-specific business automation, production changes
- Companion plan: [Broad macOS desktop coverage](2026-12-10-1410_desktop-coverage_plan.md)

## Options: Expand desktop capability without confusing permission with platform support

- Bottom line: recommend layered extension of the existing engine, using accessibility actions first where available and explicit foreground control when they cannot perform the requested operation. Confidence: medium, because current gaps are verified but proposed native integrations need real-device trials.
- Where we are: source inventory and official API documentation read; next is a gated roadmap and a fully specified first discovery increment.
- Need from M: nothing for planning; architecture choices remain proposed until the plan is approved.

### The problem, framed

- What: complete supported tasks across displays, app/window states and native/web/canvas interfaces.
- Why: a task should not fail merely because the required control is absent from the accessibility tree or the window is outside the main display.
- Who: an authenticated agent acts for the host user; that user's withdrawal and concurrent desktop work remain authoritative.
- When: no deadline supplied; estimate by milestones, never weaken verification to claim completion.
- Where: macOS engine, policy-to-engine boundary, tool contracts and compatibility fixtures.
- Which: existing fixed native scripts, accessibility actions, screen capture and global foreground input; evaluate Apple capture and text recognition APIs.
- How: measure capability, implement missing primitives, route explicitly, verify state, report partial/unsupported results.
- How much: assumption, 20-35 engineering days for initial broad-coverage release, with a two-day feasibility gate before committing to a helper or compatibility promise. No monetary quote or measured throughput claim.

### What must be true

| Condition | Current evidence | Strength |
| --- | --- | --- |
| Preserve current identity, mode, Stop and lease owners | server/mcp.ts:268-282,393-432,486-548,686-721; server/policy.ts:18-31,45-123 | verified, strong |
| Add display-aware coordinates/capture, not simply relax bounds | server/engine.ts:103-107,236-277,334-352 | verified, strong |
| Background input depends on the app exposing and accepting an action | server/background-scripts.ts:41-65,122-153; Apple action API documents unsupported/not-implemented errors | verified, strong |
| API timeout cannot be interpreted as proof of zero effect | Apple action API discussion states timeout may not mean failure; current engine already reports unknown effects at server/background-scripts.ts:65 | verified, strong |
| Per-process event posting does not establish exact-window delivery or cross-app compatibility | installed SDK CGEvent.h:355-374 describes process routing, not window correctness | inferred, moderate; requires fixture trials |
| OCR can help read labels but cannot prove widget identity or app outcome | Apple Vision text recognition returns text/confidence/boxes, not UI action semantics | inferred, moderate |
| Existing bridge can reliably invoke the proposed capture/OCR APIs | unverified: bounded bridge prototype on supported macOS versions, no shipped runtime dependency until checked | unsupported until trial |

### Options

| Aspect | Layered engine extension (recommended) | Immediate native-engine rewrite | Foreground-only expansion |
| --- | --- | --- | --- |
| How it works | Keep policy and tools, add display/window primitives, visual reads and declared foreground transitions; helper only after trial | Replace fixed scripts with a packaged native process for every operation | Add displays and richer global input, rely on screenshots and foreground activation |
| Fit | Existing foreground and background paths already share policy and serialization | Existing policy reusable but native contracts and distribution change broadly | Reuses pointer/key/capture path, less background investment |
| Gives up | More integration boundaries; capabilities ship incrementally | Stable bridge and lowest-risk rollback; large initial investment | Concurrent user work and inaccessible offscreen operation |
| Effort, assumption | 20-35 engineering days, two-day feasibility gate | 30-50 engineering days, packaging/signing evidence required | 7-12 engineering days for narrower first milestone, not full parity |
| Money | Existing tooling initially; native release infrastructure cost not quoted | Signing/build infrastructure cost unverified | Existing tooling initially |
| Blast radius | Additive contracts and native adapters; preserve old tools | Every native operation plus packaging and permission identity | Most foreground tools and privacy/capture coordinates |
| Undo | Disable/unship new tools; old tools remain | Old engine must coexist until parity proved | Revert new display/input forms, retain defaults |
| Failure | Unproven APIs or silent context escalation; solved by gates and explicit execution mode | Native helper fails permissions, startup or parity | User focus interrupted; cannot satisfy non-disruptive background tasks |
| Evidence | engine.ts:174-205,255-296; mcp.ts:486-548,895-925; SDK sources below | same sources demonstrate current breadth to reproduce; no evidence requiring full replacement | engine.ts:255-296,334-352 |
| Completeness | 8/10 for roadmap coverage, not a measured success percentage | 8/10 intended breadth, lower implementation confidence before parity | 6/10, intentionally limited |

RECOMMENDATION: layered engine extension because it keeps existing permission ownership while adding the actual missing capability at its source. Scores rate planning coverage, not production reliability.

### Dropped approaches

- Remove more Bypass checks: mode policy already ignores saved scope and app blocks in Bypass; that cannot add display capture or accessibility actions. [verified: server/mcp.ts:268-274; server/policy.ts:18-20]
- Advertise process-posted events as universal background control: documented process routing does not prove delivery to the intended control. Trial only, not baseline architecture. [verified: SDK CGEvent.h:355-374; inference, moderate]
- Private window-server APIs, permission-database edits and drivers: excluded as deployment/security commitments not necessary to test public API coverage; no claim that they solve the gaps.
- Treat capture as proof that a minimized/other-desktop window is actionable: observing pixels and routing input are different contracts. [inferred: Apple capture documentation versus action API, moderate]

### Flow of the recommended option

```text
Authenticated request -> current policy and human withdrawal
                      -> capability observation <-- new
                      -> choose declared execution context <-- new
                           | accessibility action when supported
                           | foreground control when authorized
                           | unsupported/manual requirement when blocked
                      -> send input once -> fresh outcome verification
```

### Recommendation

Build a compatibility baseline first, then display geometry, window lifecycle, visual observation, richer input and explicit routing. Prefer a narrow helper for APIs the existing bridge cannot invoke robustly, not an unconditional engine rewrite. Do not promise other-desktop, minimized or protected-content behavior before trials.

### Confidence and gaps

- High confidence in current gap locations, grounded in source. Medium confidence in the staged approach, grounded in existing shared policy and documented platform primitives.
- Unknown: active-layout shortcut mapping, supplementary Unicode handling across apps, OCR language/revision support on deployment versions, minimized/other-desktop capture freshness, activation behavior, real pre/post-action timing and helper permission attribution.
- A two-day trial must produce per-scenario results before any helper architecture or OS compatibility floor is accepted. A failed trial changes the design, not the reported result.
- No app success rates, benchmarks or cross-platform parity were measured. No negative cases were hidden as successes. Status quo is not a recommended option because it leaves the requested gaps unchanged.

### Sources

1. Computerise v0.16.0, commit ae9412dcd4dd7d58cb24e0d1bb65bb032f278ce1: server/engine.ts, server/background-scripts.ts, server/mcp.ts, server/policy.ts, shared/contracts.ts and shared/workflows.ts. Read in this session. Primary implementation evidence.
2. [Apple: Capturing screen content in macOS](https://developer.apple.com/documentation/screencapturekit/capturing-screen-content-in-macos). Current documentation, read via official documentation JSON. Sample requires macOS 15/Xcode 16; do not confuse sample requirements with every API's introduction version. Describes display/window filters and capture configuration. Publication date not supplied.
3. [Apple: SCShareableContent](https://developer.apple.com/documentation/screencapturekit/scshareablecontent). macOS 12.3+ in documentation. Available captures are displays, apps and windows; does not guarantee actionable offscreen windows. Publication date not supplied.
4. [Apple: AXUIElementPerformAction](https://developer.apple.com/documentation/applicationservices/1462091-axuielementperformaction). macOS 10.2+, page metadata current 15.4; cross-checked installed SDK and existing caller. Unsupported/not-implemented errors and uncertain timeout semantics. Publication date not supplied.
5. [Apple: Recognizing Text in Images](https://developer.apple.com/documentation/vision/recognizing-text-in-images). Unversioned article, cross-checked installed SDK VNRecognizeTextRequest.h (API introduced macOS 10.15; request revisions differ). On-device text/confidence/boxes, language support queried at runtime. Publication date not supplied.
6. [Apple: CGDisplayBounds](https://developer.apple.com/documentation/coregraphics/cgdisplaybounds(_:)). macOS 10.0+. Global coordinates relative to top-left of main display; cross-checked CGDirectDisplay.h:110-118. Publication date not supplied.
7. [Apple: CGEvent postToPid](https://developer.apple.com/documentation/coregraphics/cgevent/posttopid(_:)). macOS 10.11+. Cross-checked SDK CGEvent.h:355-374: process event stream, not a window-delivery guarantee. Publication date not supplied.
8. [Apple: NSRunningApplication activate](https://developer.apple.com/documentation/appkit/nsrunningapplication/activate(options:)). macOS 10.6+. Returns activation result; existing engine separately observes activation. Publication date not supplied.
9. Installed macOS SDK 26.5 under /Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk/System/Library/Frameworks/: CoreGraphics CGDirectDisplay.h and CGEvent.h; ScreenCaptureKit SCShareableContent.h and SCScreenshotManager.h; Vision VNRecognizeTextRequest.h. Primary cross-check for signatures and availability. One-shot captureImage API introduced macOS 14; no decision to raise runtime minimum yet.

## Method

- Minimum: five credible primary/secondary sources, at least one primary. Used project source, Apple documentation and installed SDK headers; these are two unlike evidence forms but platform docs/headers share an author. No independent benchmark validates app compatibility; compatibility claims remain gated rather than asserted.
- Time box: 20 minutes for source/documentation discovery, stop when additional API documentation would not establish cross-app runtime behavior. No runtime trials in planning.
- Known: current main-display bound, action allowlist and common policy. Unknown: proposed integrations' runtime behavior; check with disposable fixtures and explicit per-app results.
- Locations: current source at latest fetched origin/main; Apple Developer documentation, official documentation JSON and SDK 26.5 headers.
- Search: ScreenCaptureKit multiple displays, AXUIElementPerformAction, CGEventPostToPid, Vision text recognition; excluded forum assertions and private-API anecdotes from conclusions.
- Three HTML documentation fetches returned no usable body; official JSON supplied usable text. One supplementary guessed accessibility URL returned 404; no claim depends on it.
- No measured trial, dataset or benchmark reported. Proposed effort numbers are assumptions, not observations.

## Independent check

Independent, present as is; 0 blocking, 0 must-verify, 1 note fixed. All research criteria passed except reproducibility of the proposed future trial. Response: fix, move the explicit trial scenario set and decision thresholds into the companion desktop-coverage plan and narrow this brief's completion condition accordingly. Applied, not re-checked. No compatibility trials were run or claimed.
