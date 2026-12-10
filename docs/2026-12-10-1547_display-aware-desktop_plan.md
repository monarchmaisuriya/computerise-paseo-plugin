# Display-aware desktop coordinates and capture

- Date: 2026-12-10 15:47
- Status: approved for implementation under the continuing desktop-coverage task; full because capture and input coordinate contracts change
- Repository: computerise-paseo-plugin; baseline 29a1c36f86bc36a5cbfddb1abaef83e0f4036d71
- Files: server/engine.ts, server/engine-scripts.ts, server/mcp.ts, server/test-engine.ts and corresponding tests; README.md, OVERVIEW.md, server/plugin.ts; proposed new server/displays.ts and server/displays.test.ts
- Subagents: independent plan and code checks, not parallel source editing

## Context and problem

Coordinate validation currently rejects points outside the primary display. Screenshots and zooms select that display implicitly. Broader desktop work needs one global coordinate system and explicit image origins, not unchecked removal of bounds. [verified: server/engine.ts:113-118,270-311,368-386]

## Goals / Non-goals

Support active display enumeration, explicit display capture/zoom and points on active displays, preserving existing capture privacy, policy and omitted-argument behavior. Detect display-layout changes during capture and before input. Success: deterministic negative-origin/mixed-scale/disconnect/rotation metadata cases pass and actual connected display enumeration/capture works. Guardrail: zero regression in existing tests; no wrong-display fallback. Check on increment completion. Physical secondary-display input remains unverified without hardware, not counted as complete.

No native helper, permission changes, aggregate desktop image, gesture/layout/window-lifecycle implementation in this increment. Those remain separate open roadmap tracks; this is the coordinate foundation, not completion of all tasks.

## What is true today

- Native status uses NSScreen.screens[0]; Cocoa frames convert to global top-left coordinates using primary height. The window hit test already uses the inverse conversion. [verified: server/engine-scripts.ts:27-78]
- Capture supports existing main-display CLI and private window composition with hide rectangles; those implementations can accept an explicit global region without a second backend. [verified: server/engine.ts:368-432]
- MCP capture masking/revocation is shared and already encloses optional OCR; existing read result assignment binds foreground app. [verified: server/mcp.ts:288-340,455-493]
- Display IDs, origins, widths/heights/scales are available through NSScreen and its NSScreenNumber device description. Native inventory on this host returned id=1, origin=(0,0), 1512x982 logical points, scale=2. [verified: native probe in this task]
- Exact capture-to-display-layout binding is nothing found in current MCP state. Add a per-agent ephemeral layout observation rather than reinterpret coordinate arguments.

## Options considered

| Aspect | Extend current global-coordinate path | New independent multi-display engine |
| --- | --- | --- |
| Mechanism | Enumerate active displays; optional selected display in capture, validate global points against union | Duplicate captures/input and policy integration |
| Fit | Existing window bounds/masks already global | Requires privacy parity from scratch |
| Gives up | No all-displays mosaic; one display per capture | Simple rollout and small diff |
| Cost/risk | Assumption: one focused day; cross-layer coordinate tests | Several days assumed; duplicate authorization risk |
| Failure | Topology race or image origin confusion | Same geometry risks plus new backend |
| Evidence | Current engine capture/composition and native inventory above | No existing code requiring replacement |
| Completeness | 8/10 until real secondary-display trials | 6/10 before backend parity |

RECOMMENDATION: extend current path because it owns current coordinates and masking. Retain old tool names and defaults.

## Decision

[decided] Introduce internal DesktopDisplay shape `{id,x,y,width,height,scale}`, all global logical points except positive scale and integer ID. Status keeps its existing `display` field and gains optional `displays` for backward-compatible internal fixtures. Native implementation always supplies displays. Old test/native adapter responses without it normalize to primary display id 1. Current tool callers see no schema removal.

[decided] Existing screenshot/zoom gain optional positive `display_id`; omitted selects primary and keeps the existing main capture route. Explicit capture uses selected global rectangle. Zoom regions remain global logical points, must lie in selected display. Screenshot image pixels are resampled to logical point size; zoom uses selected scale. MCP reports origin, ID and point/image relation, while OCR remains image-local. Add display inventory to status output; no new tool names or SDK lifecycle changes.

[decided] All pointer primitives validate finite points against individual display rectangles, never a bounding box that includes gaps. Drag endpoints may be on different displays, but every sampled path point must lie on a display; unsupported gap-crossing path refuses instead of silently clipping. Existing default main-display error text remains when no point belongs to any display. New pure conversion/selection/layout helpers own geometry.

[decided] Capture snapshots the complete display list and compares it after processing before returning. Native pointer receives expected layout from the engine and rechecks the live list immediately before first event. MCP stores layout signature with accepted foreground reads; point/element/drag planning validates against it and rechecks at execution. Revocation clears observation; explicit fresh read reestablishes it. Existing open_app->keyboard behavior unchanged; keyboard does not need a pointer layout observation.

## Cost and scope

One-day implementation budget assumption, based on existing bridge/capture primitives rather than measured migration history. Highest risk: wrong image origin or privacy mask offset. Blast radius: native status, coordinate input and capture; existing API defaults remain. No data migration. Revert new optional arguments and native array to roll back; no persistent changes. Defer rotation physical tests and all-display mosaic, never geometry correctness.

## Design

```text
Authenticated caller -> current mode/scope/lease
                     -> observed display layout <-- new
                     -> explicit selected image region / global point
                     -> existing mask + capture or native target check
                     -> layout unchanged check <-- new
                     -> existing final disclosure checks
```

New server/displays.ts contains pure validation of layout, selection by optional ID, point containment and deterministic layout fingerprint. Reject duplicate IDs and invalid scales/dimensions. Explicit capture refuses overlapping/mirrored rectangles because rectangle capture cannot prove physical display identity. Global input permits overlapping membership. The fingerprint includes primary ID separately and sorts the remaining inventory by ID, so non-primary order changes do not invalidate observations, but primary identity changes do. The action's immutable observed inventory reaches engine validation and native posting without being replaced by a fresh layout.

For screenshot onlyPid/front-app scope, compose only requested region with existing global layer bounds and hide masks. Never replace unavailable selected display/window with full desktop. Explicit region capture uses screencapture -R x,y,width,height; local man page confirms rectangle syntax and separate -D display numbering. Stable native IDs are not CLI ordinal indexes. Default path remains -m. Compare layout before/after even when a display disappears during capture/OCR. No newly broader saved scope. Outside Bypass, restrictions still refuse legacy foreground tools.

Design checklist: safe defaults unchanged; additive arguments; bound display count 64 and geometry finite; native/capture operations retain timeouts; no new persisted data; metadata-only diagnostics; no UI changes or experiment; missing physical hardware labeled unverified; tests cover empty lists/duplicates/NaN/gaps/scale/selected ID mismatch/layout reordering/disconnect. Source APIs: Apple NSScreen.screens and CGDisplayBounds official documentation, cross-checked native inventory/local SDK and screencapture manual in this session. No OS minimum increase.

Threat model: spoofed selection fails schema/active-ID selection; stale topology fails signature/native recheck; hidden pixels use existing mask composition and final revocation checks; two agents remain lease-isolated. No capture content in new logs. Layout data retained only per agent until revoke/turn-end cleanup.

## Risks and mitigations

| Risk | Likelihood / impact | Detection/mitigation |
| --- | --- | --- |
| Image origin mistaken for desktop origin | High / wrong target | Explicit metadata, negative-origin tests, no implicit coordinate translation |
| Gap accepted inside bounding rectangle | Medium / wrong target | Individual rectangle containment and path samples |
| Display replaced during async work | Medium / wrong display | Layout signature before/after plus native check |
| Hide masks offset incorrectly | Medium / privacy | Composition global coordinates and nonzero-origin fixture assertions |
| Physical behavior differs from fakes | Medium / correctness | Native primary tests now; real secondary mandatory before verified multi-display support claim |

## Acceptance criteria

- Given existing calls without display_id, screenshot/zoom output dimensions and capture route stay unchanged.
- Given explicit secondary display, screenshot selects its global rectangle and reports its origin; zoom uses its scale and refuses regions outside it.
- Given negative global coordinates in an active display, point input is allowed; given a gap/off-desktop/invalid point, it refuses.
- Given display disconnect/layout change after observation or before native posting, no input is sent; capture returns no image on changed layout.
- Given saved scope or hidden windows, explicit-display capture obeys the same existing privacy checks and masks.
- Given native layout enumeration, actual primary display metadata matches capture dimensions on this host; untested secondary configurations remain labeled.

## Rollout and rollback

Tests first: pure geometry, engine boundary and MCP endpoint. Then read-only native inventory/capture tests on available display, full suite/typecheck, independent code check. Do not post desktop input while human activity is recent. Do not claim 60-scenario or physical dual-display verification from synthetic tests. Code PR may be experimental until hardware proof; release decision separately records verified scope. Prior v0.17.0 remains rollback baseline with no data migration.

## Parts

| File | Operation | Why |
| --- | --- | --- |
| server/displays.ts, server/displays.test.ts | new | Geometry/layout owner and synthetic cases |
| server/engine.ts, server/engine-scripts.ts, server/engine.test.ts | change | Inventory, validation, capture selection, native topology guard |
| server/mcp.ts, server/test-engine.ts, server/mcp.test.ts | change | Optional capture argument, metadata and observation guard |
| server/engine.live.test.ts | change | Available-display native read-only validation |
| README.md, OVERVIEW.md, server/plugin.ts | change | Coordinate semantics and verification limits |

- [x] Add pure geometry tests red/green. Done: negative origins/scales/gaps/invalid/duplicate/reordering pass.
- [x] Add engine/native topology and selected-capture tests red/green. Done: old default and new explicit behavior pass.
- [x] Wire MCP capture metadata/selection and observation topology checks. Done: endpoint privacy/stale-layout cases pass.
- [x] Run native read-only checks, full suite/typecheck and independent diff check. Done: exact results and remaining hardware gap recorded.

## Independent check

Independent plan review: 0 blocking, 3 must-verify and 1 note addressed. Immutable observed layout now reaches both engine and native checks, with late-change/zero-event regressions. Real primary screenshot decoded dimensions and a generated-image negative-origin/scaled/partial-mask pixel test pass. Mirrored selection and primary identity rules clarified above. Applied, not re-checked. Physical secondary-display proof remains an explicit open verification gap, not a passed test.

Independent code review found one blocking stale-layout refresh and one must-verify mirrored identity issue. Both fixed: only coordinate-bearing reads refresh layout; exact stale-screenshot/cursor-read/click regression kills old behavior. Explicit overlapping/mirrored capture now refuses rather than making an unproved physical-ID claim. Applied, not re-checked. Explicit capture/zoom bytes normalize through compositor; no test assertion was weakened.

## Changes made

Implemented display geometry owner, native inventory, explicit display capture/zoom, global point bounds, stale-layout observation/native checks and status metadata. Current verification: 504 default tests passed, 29 optional native cases not enabled; typechecks passed. Two read-only native cases passed: decoded explicit-primary dimensions and actual negative-origin scaled mask pixels. No physical secondary-display input claim. Final code review pending.

After code-review fixes, final default suite: 506 passed, 29 optional native cases not enabled; client/server typechecks and whitespace checks passed. Geometry-edge and stale-layout-refresh mutations were caught. Native explicit screenshot/zoom decoded dimensions and negative-origin scaled mask pixels passed. Source implementation complete for this increment; physical multi-display certification and all other roadmap tracks remain open. No runtime release claim.

## Open questions

Physical secondary/mixed-scale/rotated/disconnect behavior cannot be certified with one attached display. Implementation and synthetic checks proceed; measured physical coverage and the broader roadmap remain incomplete. No helper or private API is proposed.
