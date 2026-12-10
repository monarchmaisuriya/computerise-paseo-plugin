# Read text from authorized capture pixels

- Date: 2026-12-10 14:27
- Status: in progress (scoped 0.17.0 release verification); full because optional model-visible capture output and native processing change
- Repository: computerise-paseo-plugin; base cfa1f4ab75757cc102e626a53e73247db15c330b
- Scope: server/engine.ts, server/engine-scripts.ts, server/mcp.ts, server/test-engine.ts, corresponding tests, README.md, OVERVIEW.md and server/plugin.ts guidance. No client UI, dependency, persistent schema or permission change.
- Subagents: independent plan check and final code check

## Context and problem

Agents using accessibility snapshots cannot read text drawn only into pixels. The existing screenshot and zoom tools already capture policy-authorized, masked pixels and recheck mode/epoch before disclosure. A separate screen capture for text recognition would duplicate those boundaries. [verified: server/mcp.ts:290-328,455-481,686-714,1004-1021]

## Goals / Non-goals

Add optional `ocr: true` to screenshot and zoom. Return bounded recognized strings, confidence and image-local top-left rectangles for exactly the returned image. Default output remains unchanged. A successful recognition request is not proof of UI identity or task completion. No automatic click, text selection, foreground fallback, arbitrary file-path argument or external service.

Success metric: five repeated synthetic-image recognitions match exact expected text using the product engine, plus duplicate-label and blank-image cases. Guardrails: no extra capture, no recognized data after revocation, no change to hidden-window or saved-scope behavior. Check on increment completion, 2026-12-10. Broader roadmap benchmarks remain incomplete.

## What is true today

- Engine capture returns jpeg bytes, width and height; private script method validates native JSON and has a timeout. [verified: server/engine.ts:45,142-157,334-352]
- Fixed scripts are registered in SCRIPTS and run in a long-lived host; interrupt rejects active/queued requests. [verified: server/engine-scripts.ts:388; server/script-host.ts:117-128]
- screenshotSpec uses Record<string, never>; screenshotAfter reuses it with no args, so optional OCR must not accidentally enable recognition after every input. [verified: server/mcp.ts:288-306,602-613,711-713]
- Zoom reports full-pixel dimensions, screenshot reports logical-point dimensions, so text boxes must be explicitly image-local and not advertised as desktop coordinates. [verified: server/mcp.ts:301,1017; server/engine.ts:334-352]
- Native Vision request works with NSDictionary.dictionary and NSMutableArray.array; synthetic feasibility tests already prove its basic form. [verified: server/desktop-coverage.live.test.ts:9-27; docs/desktop-coverage-feasibility.md]
- Real background range-edit test previously reported pointerChanged=true. Later diagnostic control had constant pointer and growing hardware movement idle clock. This excludes a claim that every edit necessarily moves the pointer, but does not attribute earlier movement. No pointer fix is proposed and no assertion is weakened. [verified: original failure in docs/desktop-coverage-evidence.json; diagnostic JSONL retained outside repository and to be summarized in this increment]

```text
Current caller/policy -> existing masked capture -> optional OCR <-- new
                      -> existing final revocation checks -> image + text
```

## Options considered

| Aspect | Optional capture OCR (recommended) | Separate capture-text tool | Native helper rewrite |
| --- | --- | --- | --- |
| How | Recognize bytes of the image already captured | Add a new tool with duplicate target/capture arguments | Replace native runtime |
| Fit | Existing read policy and disclosure owner | More contracts and tool-list lifecycle | Unnecessary for proven Vision bridge |
| Gives up | Image is still returned; no text-only response yet | Simple compatibility and shared output | Small deployment footprint |
| Cost, assumption | One focused day, no new dependency | More endpoint/registration changes | Packaging, signing and permission attribution |
| Failure | Timeout/malformed response must fail explicitly | Capture policy diverges between tools | Startup/permissions failure |
| Undo | Old calls omit option; old runtime can ignore additive args | Remove advertised new tool | Restore old engine |
| Evidence | mcp.ts:290-328,455-481 | same shared boundaries | proven existing bridge above |
| Completeness | 9/10 for bounded capture text | 8/10, unnecessary duplication | 5/10 until native parity |

RECOMMENDATION: optional capture OCR because recognition must consume the exact authorized image, not recapture the desktop.

## Decision

[decided] Add optional boolean OCR argument to existing screenshot/zoom schemas. No new tool name or durable storage. This is compatible with calls omitting the argument. Contract: appended text is JSON with `coordinate_space: "image-top-left"`, width, height, `cut`, and observations of text, confidence and `[x,y,width,height]` image-local rectangles. It does not provide actionable element numbers. Exact external schema is additive and small; no persistent architectural commitment or helper is introduced.

[decided] Engine writes only Capture bytes to a unique private scratch file (0600), runs the fixed recognition script with that internally created path, then removes that exact file in finally. No caller/model path argument exists. This avoids command-line size limits in the per-call runner and large base64 host messages. Decode with Foundation, validate decoded size with ImageIO, run Vision, return normalized bottom-left rectangles; engine validates and converts them once. Image byte limit 10 MiB, logical dimensions positive finite integers up to 32768 and area up to 40 million, output at most 200 lines of 2000 UTF-16 units each. Native result includes `cut` beyond limits. Invalid confidence/geometry fails before disclosure, tolerance 1e-6 only for floating-point edge overflow. No inferred UI identity or language guarantee.

[decided] Recognition timeout 10 seconds through existing fixed script runner; missing framework, bad decode, native failure or invalid output is an explicit failed read, not silent empty text. Recognition failures become content-free errors before audit/history. OCR frameworks load only during recognition, never shared-host initialization. Blank image returns zero observations with cut=false. Hidden-window validation encloses capture and recognition. Existing working-app lease enforcement and final mode/epoch/cancellation checks remain. A temporary additional lease check was removed because the regression still refused without it; no new lease defect was established. No extra capture occurs.

[decided] Preserve unresolved background pointer investigation separately; it blocks claiming or releasing affected behavior. This read-only increment can be implemented and reviewed independently, but publication as a runtime release requires an explicit evidence-based release decision; do not silently redefine the broader coverage gates or claim all tasks complete.

## Cost and scope

Assumption: one working day maximum. Main risk is leaking recognized pixels from a revoked capture or confusing image coordinates with desktop coordinates. Shared read pipeline is the owning boundary. No package or data migration. If scope grows, defer OCR languages/preferences and actionable visual targeting, never privacy checks. Rollback is prior runtime with optional parameter omitted; no state repair.

## Design

Engine adds recognizeCapture(Capture), a new internal method available on the injected Engine interface. Output shape has bounded observations and cut. Script uses native objects for options/requests, serializes JSON; engine validates all fields and converts y=(1-y-height)*imageHeight. Keep rectangle values finite, bounds checked/clipped only within the stated epsilon. Confidence remains model estimate, not correctness. Tests prove distinct duplicate lines are not deduplicated or selected.

MCP screenshotSpec becomes ReadSpec<{ocr?:boolean}> and is reused by action readback with `{}`. Zoom gains the same flag. Append only OCR text, leave original image and explanatory text unchanged. JSON states image-local coordinates. Text recognition never updates element tables and never creates actions. Failure emits no image or recognized text through normal call failure. Existing audit stores metadata only.

Design checklist: (1) default false, no new settings; (2) compatible option, defaults unchanged; (3) native request bound to 10 seconds, no latency claim; (4) existing persistence unchanged; (5) spoofed file paths unavailable, masked bytes only, final epoch/mode/cancel checks, tests for two-agent shared lease; (6) one server/engine path, diagram above; (7) existing tool error/audit sufficient, no recognized contents in logs; (8) OCR output reaches provider like screenshot, memory-only, no UI changes; (9) no live A/B test; (10) Vision API available since macOS 10.15, checked official docs and installed SDK, real local fixture needed; (11) empty, invalid, huge, Unicode, duplicate, native failure, timeout, revoke and concurrency tests; (12) screenshot display/front-app, zoom, masked capture, input readback, native repeated requests covered; (13) caps conservative, no unlimited values; (14) later text-only or language settings require measured need.

Source: https://developer.apple.com/documentation/vision/recognizing-text-in-images and https://developer.apple.com/documentation/vision/vnrecognizetextrequest, API macOS 10.15+, cross-checked SDK26.5 Vision headers. Article has no version; runtime compatibility outside tested host remains unverified.

## Risks and mitigations

| Risk | Likelihood/impact | Mitigation/proof |
| --- | --- | --- |
| OCR recognizes unauthorized pixels | Medium/high | Pass returned masked image bytes only; engine spy and mask privacy tests |
| Revocation during OCR returns text | Medium/high | Existing post-run and post-audit checks, downgrade/Stop/cancellation tests |
| Image coordinates treated as desktop | Medium/high | Explicit coordinate_space and pixel dimensions, no element numbers, zoom test |
| Huge image/output consumes resources | Medium/medium | Byte/dimension/area/line/text limits before processing and native output cap |
| Runtime bridge drift | Medium/medium | Real product script, same long-lived host repeated fixture tests |
| Pointer failure falsely declared fixed | High/high | Retain original failure and diagnostic evidence, no runtime pointer patch |

## Acceptance criteria

- Given default screenshot/zoom, when called without OCR, then image/text remain unchanged and recognition is not invoked.
- Given OCR requested, then recognizer receives exactly the already-authorized capture bytes, with no second capture.
- Given top/bottom normalized boxes, then image-local top-left rectangles match exact expected dimensions; invalid shapes refuse.
- Given blank/duplicate/Unicode fixtures, then empty results, duplicate observations and exact Unicode are preserved within stated bounds.
- Given oversized image or malformed native output, then read fails explicitly without returning capture content.
- Given Stop, cancellation, downgrade or lost lease during OCR, then no recognized text is disclosed.
- Given two agents, then an outsider never bypasses the screen lease to request capture/OCR concurrently.
- Given optional screenshot after an action, then OCR is not enabled implicitly.
- Given repeated product-engine recognition on one native host, then five synthetic text cases pass and changed-image text fails.

## Rollout and rollback

Implement tests first. Run affected engine/endpoint tests, full suite/typecheck, synthetic live product tests and privacy-revocation tests before review. No broad screen OCR on sensitive apps. Preserve existing screenshot availability when option omitted. Runtime release is not yet approved while evidence gates remain; code can be committed in an explicitly scoped PR. No changes to production services. If a later release is approved, ship additive minor version and pin installed/registry revision exactly, with no universal coverage claim. Roll back to v0.16.0 without data changes.

## Parts

| File | Operation | Purpose |
| --- | --- | --- |
| server/engine.ts, server/engine-scripts.ts | change | Validated bounded capture-byte recognition |
| server/mcp.ts, server/test-engine.ts | change | Optional schema and fake boundary implementation |
| server/engine.test.ts, server/mcp.test.ts | change | Default/limit/geometry/privacy/caller regressions |
| server/desktop-coverage.live.test.ts, server/test-desktop-image.swift | change | Product native host text/blank/duplicate fixtures |
| server/plugin.ts, README.md, OVERVIEW.md | change | New option and limitations |
| docs/desktop-coverage-feasibility.md | change | Preserve pointer controls and new measured results |

- [x] Implement engine/script with red/green validation and mapping tests. Done: bounded malformed/empty/geometry tests pass.
- [x] Wire optional screenshot/zoom OCR with red/green endpoint tests. Done: defaults/privacy/revocation/lease/readback checks pass.
- [x] Verify actual native script, full suite and typecheck; update docs; independent diff check. Done: exact evidence recorded, no unresolved finding hidden.
- [x] Publish exact scope, keeping all other roadmap tasks open. Done: commit/PR publication is limited to this reviewed increment; runtime release remains explicitly blocked.

## Independent check

Independent, present as is after fixes; 0 blocking open, 0 must-verify open, 2 applied not re-checked. Fixed the blocking diagnostic-content finding at recognizeCapture, with malformed-marker response/audit/panel tests. Fixed the framework-loading note by moving OCR imports into the native request function. Transport subsequently changed from base64 arguments to engine-owned private scratch files because per-call execution uses command-line arguments; this preserves exact-byte capture binding and has cleanup tests. Final source review required before publication.

Final independent code review: 0 blocking, 0 must-verify, 1 note. Source review approved the scoped code PR, not runtime release. Note fixed with a real synthetic JPEG case, which passed along with the other 12 native cases. Applied, not re-checked. No pointer defect was declared fixed.

## Changes made

Implemented optional OCR on authorized screenshot/zoom images with bounds, image-local boxes, private scratch-file cleanup, lazy native framework initialization and content-free errors. Endpoint tests cover default behavior, exact-byte capture reuse, hidden-window changes, Stop/downgrade/lease withdrawal, outsider ownership, zoom coordinates and action readback. First missing-method/endpoint tests observed red; content-marker mutation killed by the privacy regression. A redundant lease check was removed after a surviving mutation showed existing enforcement already covered that case.

Final verification: npm test, 490 passed and 27 optional native cases not enabled; COMPUTERISE_DESKTOP_LIVE=1 npx vitest run server/desktop-coverage.live.test.ts, 13 passed including real product-host PNG/blank/duplicate/JPEG cases; npm run typecheck and git diff --check passed. Historical background live-test failure remains unresolved; broader matrix not run. No runtime version bump or release decision.

## Open questions

No implementation contract remains open for this bounded read-only increment. Background pointer movement cause, multi-display and broader benchmark remain unresolved. Runtime release decision remains blocked until explicitly justified from evidence rather than assumed from a green subset.

## Scoped release decision

Decision: release only opt-in capture OCR as 0.17.0, not the broad desktop roadmap. Reason: the read-only feature has independent source review, 490 automated passes and 13 native recognition passes including real product-host JPEG/blank/duplicate cases. Original background live assertions passed in an unchanged release-readiness run after recent pointer activity had subsided (one native case passed; no assertions changed). The previous runs with recent mouse events remain preserved and are not reclassified as passes or a fixed product defect. Current passing evidence establishes a current regression result, not causation or universal reliability.

This revises the earlier blanket release pause for this increment only. No background input path is modified by OCR. Retain the historical pointer attribution investigation, physical multi-display trials and remaining benchmark as open work. An OCR release must not advertise those as delivered. Original native check output: ocr-release-background.log, 1 passed, run 14:46:14 local system time. Precheck mouse idle was approximately 19 seconds; post-run was approximately 11 seconds, so no claim of a fully isolated desktop interval is made.

Release tasks: align package, lock, runtime handshake and README at 0.17.0; run final suite/typecheck/native OCR; independent release-diff review; commit and merge exact tested source; tag release; update local plugin to the exact tag and verify ready; submit a separate registry pin PR for independent review. Rollback remains v0.16.0 with no data migration. Publication is not completion of the broader coverage task.

Candidate verification records are retained in capture-text-release-evidence.json with original output hashes: 490 default tests passed, 27 optional native cases not enabled; 13 native OCR cases passed; typechecks passed; original background native case passed once during release readiness. These are separate runs, not a claim that the entire live suite or broad benchmark passed.
