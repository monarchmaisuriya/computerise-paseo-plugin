# Permission review layout

- Date: 2026-12-09 14:35
- Status: approved; full, because this changes a user-facing permission confirmation. Autonomous implementation and delivery are authorized.
- Repos: computerise. Files: client/mode-review.tsx, client/mode-review.test.ts, server/version.ts, package.json, package-lock.json, README.md, CHANGELOG.md.
- Subagents: independent plan check and final diff check.

## Context and problem

People changing workspace computer permissions need to inspect exactly which chats change before confirming. The supplied screenshot shows an excessively wide review with three stacked full-width actions and a short visible chat list. Preserve all permission behavior and warnings while making the review readable.

## Goals / Non-goals

- Bound desktop content to 420 logical pixels and 440 logical pixels high, matching the documented popover budget; fit compact screens without a fixed minimum width.
- Keep one clearly emphasized confirmation, separate dismiss/refresh actions, and an independently scrolling body.
- Success metric: no horizontal overflow in a 390-pixel compact or 1440-pixel desktop fixture; confirmation remains visible while scrolling.
- Guardrail: zero permission writes before explicit confirmation; all existing coverage and stale-review tests pass.
- Check during delivery on 2026-12-09.
- Non-goals: change permission policy, replace the host menu engine, redesign unrelated workflows, add dependencies or modify host Paseo sources.

## What is true today

- The review root fills available width; its three buttons have identical surface fills and stack vertically. [verified: client/mode-review.tsx:41-63]
- Preview, apply, refresh, error and outcome state already exist. Apply consumes the displayed review; refused results remove stale confirmation. [verified: client/mode-review.tsx:10-39]
- The header constructs a review controller and validates complete coverage again before sending the conditional server request. This remains untouched. [verified: client/mode-header.ts:41-75]
- Existing component tests replace only host UI and React hooks at the native-runtime boundary. [verified: client/mode-review.test.ts:7-24]
- The main panel imports a native ScrollView rather than the sheet-aware plugin export. [verified: client/panel.tsx:1-3]
- SDK 0.20.2 exports a sheet-aware ScrollView. [verified: node_modules/@getpaseo/plugin/package.json:3; node_modules/@getpaseo/plugin/dist/client/ui.d.ts:63-64]
- Public docs are unversioned; their popover contract is independently checked against the local 0.20.2 SDK declarations and host source. [verified: https://paseo.sh/docs/plugins/reference#custom-icons-and-popover-content; node_modules/@getpaseo/plugin/dist/client/buttons.d.ts:14-27; ../paseo/packages/app/src/plugins/buttons/view.tsx:161-178]

## Options considered

| Aspect | Bound and refine existing review | Replace with a new modal |
| --- | --- | --- |
| How | Keep component/controller; own content dimensions and action hierarchy | Add modal state and move review there |
| Fit | Existing raw-canvas contract | Additional host contribution behavior |
| Gives up | Does not fix host menu chrome outside plugin scope | Adds presentation and lifecycle complexity |
| Cost / risk | Small local diff, reversible | Larger diff and focus/lifecycle risk |
| Fails when | Host outer surface independently stretches; verify and report if present | Modal contract differs across installed apps |
| Evidence | client/mode-review.tsx; SDK buttons.d.ts | SDK ui.d.ts:5-23 |
| Completeness | 9/10 | 7/10 |

RECOMMENDATION: refine the existing review because it already owns the complete confirmation lifecycle.

## Decision

- [decided] Keep the controller, all warnings, exact IDs, transitions, and explicit confirmation unchanged.
- [decided] Bound the root width/height, use consistent text metrics, separated chat rows, warning emphasis for Bypass, and one accent confirmation.
- [decided] Put Close and Refresh together on one wrapping secondary-action row, with confirmation on its own row. This works inside the documented 280-420 pixel host width without squeezing long labels.
- [decided] Leave the separate main panel unchanged: its scrolling has no reproduced defect in this task.
- [decided] Deliver a patch release, source PR, merge, local managed update, and update the existing registry PR rather than create a competing request.
- [decided] Work in the current checkout on a feature branch to preserve installed dependencies and unrelated untracked documents; no worktree or deletion.

## Cost and scope

Budget: 90 minutes (assumption, no comparable timing measured). Cut unrelated panel cleanup first. Highest risk is a host-imposed outer width that plugin content cannot control; do not silently widen scope to host changes. Scope is the review renderer, its tests, release metadata and registry pin. No server, persisted schema or permission changes. All source changes are reversible by restoring the previous release through a new ordinary change. Retain plan and branches.

## Design

The content owns a desktop width of 420 and preferred height of 440, with percentage maximums that fit smaller parents. Explicit dimensions avoid intrinsic submenu expansion. Header and footer do not shrink; the body scrolls independently. Footer uses one primary action and a wrapping secondary row. Compact uses full parent width and smaller padding, without a fixed minimum. Neutral text, 14-pixel medium header, pill controls and ghost secondary actions match the host design; only the Bypass label uses warning color.

Use only theme tokens and React Native primitives permitted by SDK 0.20.2. Preserve selectable exact chat IDs and wrapping text. Use the SDK ScrollView for native sheet gesture integration.

Design references: orchestrator references/design/ADAPTATIONS.md; impeccable/WORKFLOW.md, reference/audit.md and reference/craft-floor.md; host docs/design.md. Host-internal Button imports are forbidden to plugins, so keep the existing Pressable pattern rather than import a private host component.

Checklist:
1. Safe defaults: n/a, no new config.
2. Contracts: compatible, presentation only; no RPC/schema changes.
3. Quality: 280/390/1440 widths, long titles/IDs, both themes, long coverage list; zero body overflow and reachable actions.
4. Reliability: no new service/storage behavior.
5. Trust boundaries: unchanged, preview still read-only and apply still uses the reviewed snapshot.
6. Views: one renderer plus a scroll import; no architectural change.
7. Observation: component fixture measurements and existing visible errors; no telemetry added.
8. Accessibility: target WCAG 2.2 AA; retain role/label/disabled state, 44-pixel touch targets, live error/outcome feedback and keyboard focus verification. No new data collection.
9. Experiments: n/a, deterministic layout correction.
10. Dependencies: existing installed compiler/test tools, browser renderer and authorized GitHub/CLI access. If GUI verification unavailable, record the gap explicitly.
11. Edge cases: loading/error/success, no equipped chats, many excluded chats, long text and concurrent apply/refresh. Existing controller semantics stay intact.
12. Scenarios: all four modes, mixed equipped/excluded, zero equipped, many chats, pending apply, refused stale review, compact/wide.
13. Margins: match 420x440 host budget; body can shrink and scroll. No minimum width that overflows compact.
14. Growth: no abstraction until repeated concrete needs arise.

## Risks and mitigations

| Risk | Likelihood | Impact | Mitigation | Detection |
| --- | --- | --- | --- | --- |
| Host outer frame stretches independently | Unknown | Dialog still looks oversized | Inspect host wrapper and rendered fixture; avoid host edits outside scope | Render dimensions |
| Long IDs exceed width | Medium | Coverage unreadable | Shrinkable text and exact selectable IDs | Long-content fixture |
| Footer consumes short canvas | Medium | List unusable | Two secondary controls in one row; independent body scrolling | 440-high fixture |
| Release/registry access unavailable | Unknown | Delivery incomplete | Read status before mutation, report exact incomplete step | CLI exit/status |

## Acceptance criteria

- Given desktop layout, when the review loads, then its width is at most 420 and height at most 440.
- Given compact layout, when the review loads, then it fits the parent width and preserves 44-pixel actions.
- Given Bypass, when review loads, then all existing consequences and exact IDs remain visible in the scrollable body and confirmation is visually distinct.
- Given no equipped chats or an in-flight request, then confirmation is disabled.
- Given a rejected apply, then stale confirmation disappears and refresh is required.
- Given long coverage, then scrolling reaches the final chat without moving the footer offscreen.

## Rollout and rollback

Gate release on focused tests, full computerise default suite, typecheck, package inspection, independent diff check and rendered fixture. Do not run live desktop-control tests. Publish patch only after source PR merge. Use the managed local updater without daemon restart. Verify running status and exact revision. Update registry proposal with unreviewed pin; do not approve or merge upstream registry changes. Abort publication on failed checks. Previous safe release is v0.14.0; no data migration is required for rollback. If the installed plugin fails to run or the confirmation/list becomes unreachable, use `paseo plugin update computerise --ref v0.14.0 --json`, then `paseo plugin ls computerise --json` and require running at b513f250a4a4863db87e1cad5ef80ce8e5b44fee. [verified: CLI update --help and ls output in this session] No temporary flags.

Delivery targets: source remote https://github.com/monarchmaisuriya/computerise.git; installed runtime ID computerise, managed Git source at the same remote; existing registry proposal https://github.com/getpaseo/plugins/pull/5051 on monarchmaisuriya/plugins branch update/paseo-0202-reliability. [verified: git remote -v; paseo plugin ls computerise --json; gh pr view 5051 --repo getpaseo/plugins]

## Parts

| File | Operation | Why |
| --- | --- | --- |
| client/mode-review.tsx | change | Own bounds, hierarchy, text and scrolling |
| client/mode-review.test.ts | change | Regression coverage |
| package.json, package-lock.json, server/version.ts | change | Patch version and matching advertised handshake |
| README.md, CHANGELOG.md | change | Release and user-visible correction |

### Review presentation
- [x] Add a failing layout regression and preserve existing behavior tests. Done: expected bounds assertion failed before implementation.
- [x] Implement bounded responsive review. Done: focused tests/typecheck pass; separate panel unchanged.
- [x] Verify actual component with synthetic data in browser, long text and both themes. Done: 280/390/1440 canvases fit, desktop intrinsic width 420; short 280x280 parent fits after percentage-height correction. Keyboard input was refused by browser target verification and remains unverified; no full accessibility certification claimed.

### Delivery
- [ ] Run full default plugin suite and independent diff check. Done: no unresolved blocking findings.
- [ ] Update release metadata, commit/push, create and merge source PR, publish patch release. Done: remote merge and release verified.
- [ ] Update managed local installation and existing registry proposal. Done: running revision and registry diff verified.

## Independent check

Independent: present as is, 3 must-verify corrections applied, not re-checked. Goal, system accuracy, architecture, sequence, completeness, decision readiness, user outcome and quality targets passed. Scope note accepted: removed separate panel change. Verification corrected to include 280-pixel width. Recovery now names trigger, supported updater and exact restored revision. Version/host evidence verified against SDK package.json and host popover.tsx:57-70; delivery target and existing registry proposal recorded. Cost note accepted: 90-minute assumed budget and cut order added. Remaining runtime checks must pass before publication.

## Changes made

Review presentation implemented and browser geometry checked. Default suite: 429 passed, 13 existing environment-gated skips; typecheck passed. Independent diff review found no confirmed blocker; intrinsic and short-parent risks were measured, and the short-parent constraint corrected. Final visual simplification uses neutral text and pill-shaped ghost secondary actions, preserving all warnings and IDs.

## Open questions

None. Autonomous execution is authorized. Production services and live permission settings remain read-only.
