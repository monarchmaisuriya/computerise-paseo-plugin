# Desktop coverage feasibility results

## Bottom line

The existing JavaScript native bridge can invoke on-device Vision text recognition on a synthetic image. Five recorded fresh-process probes and five repeatable test cases recognized the expected text. This supports investigating a capture-bound OCR increment without a new native helper. It does not implement or verify a product OCR tool, broader display control or universal desktop automation.

Runtime release is blocked: one existing background live test observed pointer movement during accepted accessibility text editing, and only one physical display is connected. No runtime source, dependency, mode, permission setting or installed plugin changed.

## Environment

- Source baseline: 377ca1230e8bd3a2ec1b094545d4d8254a37f5df, runtime v0.16.0.
- macOS 26.7.3, build 25G342; arm64; Node v24.22.1; Swift 6.4.2.
- One display: 1512 by 982 logical points, scale 2, origin (0,0).
- Active keyboard source: com.apple.keylayout.ABC-India. No input-layout change was made.
- Accessibility: true from native trust probe. Existing Screen Recording/Accessibility live check passed.
- No second display, alternate OS, different machine, other-desktop or input-method transition was tested. Their coverage remains unverified.

Evidence: environment commands and native probes run in this task; full details below. Native framework availability cross-checked against Apple Vision text-recognition documentation and installed SDK headers in the companion research. No app compatibility generalization is made from API availability.

## Executed checks

Original runner outputs and their hashes are retained in [desktop-coverage-evidence.json](desktop-coverage-evidence.json). Initial probe timing values come from the original session tool response, labeled separately from file-backed logs. Individual initial-probe timestamps and raw bounding boxes were not retained; they are not reconstructed. This evidence is sufficient for the narrow mechanism report, not the complete per-scenario roadmap gate.

| Check | Result | Meaning |
| --- | --- | --- |
| npm test baseline | 466 passed, 14 optional native cases not enabled | Existing default suite green before fixture additions |
| npm run typecheck baseline | Passed | Client/server types checked |
| Existing native permission and process-refusal checks | 2 passed | Permissions available; wrong-process input refused without posting |
| Five fresh OCR bridge probes | 5 exact text matches; 376, 329, 341, 310, 311 ms | Small synthetic image supported by bridge; not a benchmark of app text |
| New synthetic OCR live test | 5 passed | Repeatable test-only mechanism |
| Deliberately changed fixture text | All 5 failed exact-text assertion | Test detects incorrect image content; fixture restored byte-for-byte |
| Existing background live suite | 1 failed | During range replacement accepted=true, foregroundChanged=false, pointerChanged=true |
| Final synthetic OCR live test | 5 passed | Restored fixture rechecked after deliberate changed-text failure |
| Final default suite | 466 passed, 19 optional native cases not enabled | Includes five new opt-in cases, not counted as executed by default |
| Final client/server typechecks | Passed | Test additions typecheck without product changes |

The five OCR timings are one sample set without warm-up adjustment. No p95 or performance target is claimed. Text: Computerise trial 2468. Source image: 600 by 160 points with high-contrast synthetic text. Vision reported confidence 1; confidence is not a correctness guarantee for other content. Tests also check normalized boxes are positive and within image bounds.

## Reproduction

From the development checkout with dependencies installed:

```bash
COMPUTERISE_DESKTOP_LIVE=1 npx vitest run server/desktop-coverage.live.test.ts
npm test
npm run typecheck
```

The opt-in test generates its own image with server/test-desktop-image.swift, then starts a fresh osascript bridge per case. All work is inside its own temporary directory; cleanup targets only that directory. It does not capture the screen, activate apps, change the clipboard or send input. No compiler dependency is added to the shipped plugin.

The existing background suite is opt-in via COMPUTERISE_BACKGROUND_LIVE=1 and uses server/background.live.test.ts. Do not run it during concurrent desktop activity when trying to attribute pointer movement. A later passing run would not erase the observed failure or by itself establish its cause.

## Bridge findings and negative results

- A direct permission probe failed because CGPreflightScreenCaptureAccess was not exposed as called. This was not classified as missing permission; the established project check supplied permission evidence instead.
- An image drawing attempt called a zero-argument selector as a JavaScript function and failed. Synthetic image construction moved to a disposable Swift fixture so drawing conversion could not contaminate the OCR experiment.
- A plain JavaScript options dictionary caused a frameworkClass selector error. Native NSDictionary.dictionary and NSMutableArray.array resolved the bridge conversion. Recognition then succeeded repeatedly.
- Required OCR data remains local synthetic input. No arbitrary path or OCR operation is exposed to agents in this increment.

## Background live failure investigation

Symptom: server/background.live.test.ts:55 expected pointerChanged=false after replace_range; received true. This is one observed failure, not a reproducible root cause.

Static trace: background range replacement computes new text and calls AXUIElementSetAttributeValue. Its before/after status reads the global pointer. No pointer-posting call exists in that range path. [verified: server/background-scripts.ts:149-170]

| Theory | Distinguishing evidence needed | Status |
| --- | --- | --- |
| Concurrent human/system pointer movement | Hardware/event-source timing and exact before/after coordinates surrounding action | Open |
| Application moves pointer as an accessibility consequence | Isolated disposable app trials with event timing and exact pointer trace | Open |
| Native coordinate/status conversion | Compare raw native status values with independent pointer reads during a nonmutating control trial | Open |

No test assertion was weakened. No repeat-to-green run was performed. No structural fix is proposed until the mechanism is reproduced and distinguished. Capture-bound read-only OCR does not depend on this action path, but runtime release remains paused under the roadmap's guardrails.

## Mechanism decision and next increment

Retain the existing bridge for further synthetic OCR validation. A helper rewrite is not justified by these results. A later runtime OCR design must accept only bytes from an existing authorized/masked capture, validate dimensions/size, map normalized bottom-left boxes into explicit image coordinates, cap results/time, bind observations to caller/epoch/target and recheck access before disclosure. It must not perform actions or silently widen capture scope. Empty results are valid observations, not proof of UI absence.

The next implementation-ready plan must cover repeated same-host calls, empty/multilingual/duplicate/rotated images, oversized inputs, timeouts, masking and cancellation, then real disposable canvas capture. No public tool/schema is chosen here. Do not ship a helper or new OS floor before detailed design and evidence.

## Remaining scope

- Complete the roadmap's other priority trials with isolated native/web fixtures.
- Reproduce and attribute the background pointer movement before any affected capability claim or runtime release.
- Real secondary/mixed-scale/rotated/disconnect display trials need appropriate hardware.
- Other-desktop/minimized freshness, layout/composition transitions, gesture cleanup and cross-app compatibility remain unverified.
- The 60 scenarios in desktop-coverage-matrix.md are definitions, not completed runs. No universal coverage claim, release, local installation update or registry artifact change is justified by this feasibility-only increment.

## Independent check

Independent source review found 0 blocking source defects and 1 must-verify evidence finding. Response: fix, retain the nine original execution logs with hashes and command/configuration metadata, preserve the timed probe response separately and explicitly record absent per-run fields. Applied, not re-checked. Review verified 60 scenario definitions and five new OCR cases, fixture-scoped cleanup and unchanged runtime scope. Execution summaries are not represented as independently rerun by the reader. The unresolved background failure and incomplete broader trials remain open.

## Subsequent read-only OCR increment

Optional capture text recognition is implemented on a separate increment using the existing authorized screenshot/zoom pixels. Product-host synthetic tests cover repeated text, blank images and duplicate lines. The capture-text plan records exact limits, transport and release conditions. This is not completion of the roadmap or an independent resolution of the pointer failure.

Pointer attribution experiments preserved the original assertions. One instrumented run failed the whole-test pointer comparison at a different location, changing from (751.69140625,429.17578125) to (776.359375,425.34375). A later file-backed diagnostic control recorded constant pointer (1263.6484375,137.78515625) through all five background actions while mouse-movement idle increased from 27.15 to 29.13 seconds. This shows range replacement does not necessarily move the pointer; it does not attribute earlier movement. Temporary instrumentation was restored byte-for-byte and removed, not shipped. The original failures remain unresolved, and no runtime pointer patch or weakened assertion is included.
