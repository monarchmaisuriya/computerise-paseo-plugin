# Dependable native-window workflows

- Date: 2026-12-04 22:45
- Status: in progress (final verification); full because public tools, permissions, desktop actions and stored recipes change
- Repository: computerise; base 1b99f0778c6386242ede3ca70b7240b4d2ab66bb
- Subagents: independent plan and implementation checks

## Context and problem

All twelve additions in the feature research are in scope. Agents need to locate controls, wait for readiness, verify results and repeat reviewed workflows without taking over the desktop. People need visible capabilities, previews, app/window restrictions, human priority, useful history, larger-document access and fair control ownership. Existing background input already uses fixed accessibility operations. [verified: server/background-scripts.ts:3-49; server/mcp.ts:624-662]

## Goals / Non-goals

Deliver all twelve features with observable behavior: condition waits; semantic search; outcome verification; capability inspector; exact-window preview; typed richer widgets/menus; per-agent scope; takeover pause; metadata task history; bounded large-document access; FIFO control queue/yield; persistent parameterized recipes with preview/run.

Success: every feature's tests and native fixture checks pass before release. Guardrail: zero implicit activation/global-input/clipboard fallback on the background path, zero scope bypass on legacy or recipe paths. Check at release on the system date. No claimed support for every app, no arbitrary accessibility action strings, no blind macro/action retries, no OCR dependency, no concurrent mutation owners, no deletion of existing work.

## What is true today

- Current background actions are press, text replacement/insertion and advertised scrolling; snapshots max at 200 controls and 2000-unit displayed values. [verified: server/background.ts:3-7; server/background-scripts.ts:14-45,61-65]
- Current tools require a numbered observation; wait sleeps a duration. [verified: server/mcp.ts:634-660,724-735]
- One lease owner exists; another is refused. [verified: server/policy.ts:44-104]
- Panel displays status, agent modes, approvals, last capture and 25 metadata entries; it does not inspect selected background windows. [verified: client/panel.tsx; server/panel-state.ts:4-28]
- Token seats identify agents, and policy is enforced server-side before desktop access. Modes persist in ControlStore; recipes and scopes do not yet exist. [verified: server/mcp.ts:521-549; server/policy.ts:156-233; shared/contracts.ts:13-22]

```text
Human client -> scope/recipe management <-- new
Agent token -> existing policy -> scope checks <-- new
            -> find/read/wait/verify <-- new -> exact-window engine
            -> approval -> action -> expected outcome <-- new
            -> bounded metadata history + selected-window preview <-- new
Recipe run -> same individual read/action checks, never a bypass <-- new
```

## Options considered

| Aspect | Extend current owners (chosen) | Replace native engine |
| --- | --- | --- |
| How | Add typed observation/workflow contracts; retain fixed scripts and central policy | Introduce helper and new automation backend |
| Fit | Existing engine, lease, audit, panel and tests reused | Reimplements proven invariants |
| Cost | Assumption: multiweek total; staged in small verifiable units | Greater unknown compatibility and packaging cost |
| Failure | AX capabilities missing in some apps, explicit refusal | Wrong-target/focus changes and new runtime failure modes |
| Undo | Additive tools and optional saved documents; scope rollback documented | Runtime rollback plus data migration |
| Completeness | 9/10 with capability limits explicit | 4/10 until new backend is proven |

RECOMMENDATION: extend current owners; the need is workflow reliability, not undocumented event routing.

## Decision

[decided] All new tools reuse authenticated identity, modes, app blocks, limits, lease and cancellation. No scoped agent can use legacy screen-coordinate/capture tools: those cannot honor exact-window scope and must clearly direct callers to window tools. Unrestricted agents retain existing behavior.

[decided] Scope is human-managed persisted allowlist of bundle IDs and optional process-instance/window IDs, checked before disclosure and mutation. Missing scope means current unrestricted behavior; empty allowlist means no desktop access. Stop and lower permissions revoke observations and in-flight work. Recipe and queue APIs cannot widen scope.

[decided] Semantic selectors use role, label, identifier and optional value/enabled filters; ambiguous selection refuses. Read options allow query, offset, limit and menus with an absolute traversal bound. Every action still uses the exact selected observation/signature, not silent retargeting.

[decided] Waits poll read-only conditions every bounded interval with a maximum 30-second timeout. Verify and optional expected postconditions distinguish accepted/verified/timed-out/unknown; never retry a mutation. Rich actions are fixed select/expand/collapse/increment/decrement/show-menu/confirm and selection-range editing only where supported; AXRaise is never allowed.

[decided] Pre-action human activity uses system idle times and current frontmost app/window context, never keystroke contents. Conservative same-app pause requires a new read. A user-controlled pause plus existing global Stop remains available. No new global key listener or stored activity log. Background app activity may be missed when not attributable; disclose this limit.

[decided] Preview captures exactly one checked window, rechecks process/window/scope after capture, returns only that image, and fails rather than display-capturing. Panel capabilities use current control metadata and per-action availability, not universal app claims. Metadata history records intent/outcome/window/time without text or screenshots; bounded in memory and existing safe audit file.

[decided] Queue is FIFO, bounded, cancellable, one lease owner; no preemption during side effects. Explicit yield invalidates observations/approval scopes. Queue acquisition never approves an action.

[decided] Recipes are human-managed validated JSON documents stored in plugin data: at most 50 recipes, 20 steps each, string parameters bounded. Steps contain a selector and typed action, wait or verification; no code/paths/network. Preview resolves parameters without executing; run resolves each step fresh through the same policy and approvals and stops on first failure with completed-step count. Never replay automatically after uncertainty or restart.

## Cost and scope

All twelve feature areas are required. Estimate is multiweek total effort, not a promise of one-session delivery. Each part below must fit a reviewable unit; unknown platform behavior gets a disposable test before shipping. No deadline supplied. Stop/replan rather than label a placeholder as complete. Blast radius: observation/action schemas, policy scope persistence, new recipe document, queue lifecycle, client RPCs/panel and capture. No new outbound service or native runtime dependency. Existing file formats remain readable; optional new scope documents require safe rollback by removing restrictions through the current client before returning to an older release.

## Design

Safe defaults: Ask unchanged, scope/recipes opt-in; waits/queues/trees/text/history bounded. Compatibility: additive tools and defaulted fields; old agents need recreation. Existing legacy tools stay unchanged for unrestricted agents. Quality targets: no wrong-target mutation in stale/scope tests; cancellation stops waits/queues promptly at next bounded read; capture never returns another window. Threats: outsider identity/scope denied on read/list/preview/action/recipe; selection ambiguity refuses; screen text remains data; recipe parameters never become source; traces omit text; repeated/expired operations do not auto-run. Concurrency: one mutation owner, generation-bound observations, FIFO requests canceled on lifecycle end. Empty input and invalid bounds/schema fail loudly; partial recipe outcome is explicit. Recovery: no resumption of partial recipes; users inspect and rerun deliberately.

Views: existing client/server/shared boundaries retained. UI follows existing theme/native components, compact layouts, 44px controls, readable warning/empty/loading/error states and semantic selected/disabled state. Sources: orchestrator design/ADAPTATIONS.md and impeccable/reference/craft-floor.md. Render actual panel with sample data in wide/compact and light/dark before ship.

Observability: history and tool outcomes distinguish accepted vs verified vs timeout; capability failures show reason. No telemetry. Store only allowlist/recipe configuration; captured bytes private temporary then bounded memory. No persistent screen recording. Experiments/A-B: n/a. Required access: local macOS Accessibility/Screen Recording already granted; never grant automatically. Limits use safe bounds and explicit timeouts, not unbounded work. Extend later only after app-specific evidence.

## Risks and mitigations

| Risk | Consequence | Mitigation / proof |
| --- | --- | --- |
| Scope enforced only on new tools | Legacy screenshot/action bypass | Refuse legacy desktop calls for restricted agents; owner/outsider matrix |
| Searching retargets after approval | Wrong control | Resolve before approval, retain signature and compare before mutation |
| Large values/trees lose identity | Overwrite unseen change | Complete bounded comparison identity/text-range checks; no truncation-based edit |
| Polling hides action uncertainty | Duplicate side effect | Poll reads only; mutation once; explicit unknown result |
| Recipe bypasses checks | Privilege increase | Reuse exact read/action execution path per step |
| Preview shows wrong app | Private content disclosure | Exact-window capture and before/after identity/scope checks |
| Queue survives cancellation | Unexpected later control | Abort/lifecycle cleanup and ownership generation tests |
| Human-activity attribution imperfect | Agent interrupts person | Conservative same-app pause plus manual pause/Stop; documented limits |

## Acceptance criteria

1. Given a delayed condition, wait returns matched/timeout with elapsed time and stops on cancellation/Off/Stop.
2. Given unique/duplicate/no semantic matches, search returns correct target/ambiguity/no match without mutation.
3. Given a requested postcondition, input occurs once and result says verified only when that condition is observed.
4. Given unsupported/disabled/secure control, inspector explains available actions and mutation refuses appropriately.
5. Given selected-window preview, only that window is captured; changed scope/identity refuses bytes.
6. Given supported widget/menu, typed action changes it without activation/global input; unsupported actions refuse.
7. Given restricted agent, list/read/action/preview/legacy/recipe cannot access outside allowed apps/windows.
8. Given recent attributable same-app human activity or manual pause, background input refuses and requires fresh read.
9. Given task events, history shows bounded redacted target/action/outcome/timing, no typed text.
10. Given large tree/long field, bounded query/pagination/range edit reaches intended data without stale suffix overwrite.
11. Given two waiters, control grants FIFO; canceled waiter never acquires; yield invalidates prior observations.
12. Given recipe preview/run, parameters validate, preview causes zero actions, run applies every normal check and stops after first failed step.

## Rollout and rollback

Baseline -> red/green tests per feature -> native disposable fixture -> full suite/typecheck/package -> rendered panel -> independent review/fixes -> explicit-path commit/PR/merge/release -> local managed Git update exact revision -> original checkout fast-forward preserving untracked work -> existing registry PR update. No release with missing feature placeholders. Keep current scopes enforced when rolling back: clear scopes intentionally via current client or leave plugin disabled, never silently drop restrictions on downgrade. Recipes remain inert data on rollback; no auto-run.

## Parts

| Owner/files | Operation | Purpose |
| --- | --- | --- |
| server/background.ts, background-scripts.ts, engine.ts | Change | Rich observation, widgets, text ranges, capture, human idle checks |
| shared/workflows.ts, server/workflows.ts and tests (new) | Create | Selector/condition/recipe contracts and pure bounded logic |
| server/access.ts and tests (new), shared/contracts.ts, server/plugin.ts | Create/change | Persisted human-managed scope, RPCs and cleanup |
| server/policy.ts, mcp.ts, panel-state.ts | Change | Queue, policy integration, waits/results/history/recipes |
| client/workflows-panel.tsx (new), client/panel.tsx | Create/change | Window inspector, preview, scope, queue/history/recipe UI |
| server/background.live.test.ts, test-background-fixture.swift, module tests | Change | Native and synthetic acceptance matrix |
| README.md, OVERVIEW.md, package/version/lock/manifest | Change | Usage, limits, release metadata |

### Rich observation and typed workflow contracts
- [x] Selector/search, richer state, bounded tree/text access and widgets. Unique/ambiguous selectors, disabled state, bounded traversal and native full-value/range/increment checks implemented and tested. Exact-window scopes exclude app menus; app-level grants permit typed menu operations.

### Wait and verify
- [x] Bounded cancelable conditions and one-mutation postconditions. Tests prove configured recipe timeout, epoch revocation, no duplicate action, and no protected postcondition disclosure after revocation.

### Scope, human priority and queue
- [x] Server-owned restrictions, manual/recent-activity pause, FIFO/yield and lifecycle cancellation. Scope owner denies legacy paths, filters discovery and checks read/action/preview/recipe. Concurrent write failure regression keeps denial. Operation epochs and request tickets prevent reacquisition after cancellation. Native immediate activity check plus idle-clock fixture passes; attribution remains conservative, documented.

### Inspector, preview and history
- [x] Exact-window capture and client controls with bounded metadata history. Native selected-window capture passes. Actual panel rendered with sample host data: compact/wide no overflow, minimum 44px controls, selection enables inspection, capability result visible. Client resets previews/cache on Stop and scope changes. Full assistive-technology conformance is not claimed.

### Recipes
- [x] Human-managed save/list/preview/run/delete with validated parameters and per-step policy. Recipe rendering validates declared parameters, reparses output, immutable run copy; endpoint test proves zero-action preview and normal action dispatch; lifecycle/timeout tests stop work without retry. Range operations remain explicitly interactive, not recipe steps.

### Ship
- [ ] All twelve acceptance criteria proven; independent review, commit/merge/release/local update/registry PR. Record exact verification/revision.

## Independent check

Independent plan check found three blocking contracts and three bounded verification notes. All answered fix; applied, not re-checked:

- Scope store: absent file is initial unrestricted state, valid empty apps is deny-all, malformed/unreadable/unsupported state denies all desktop calls until repaired by human management. Scope changes revoke running work before persistence; failed persistence keeps the affected agent denied until a successful save. Widening is usable only after write succeeds.
- Preview: new human inspector returns bytes directly and never stores them in PanelState. Agent preview is returned directly only after current scope/mode/window checks. No new image IDs/cache retrieval. Existing screenshot memory is cleared on Stop and restriction changes; client image cache must be cleared with those controls. Human preview intentionally has host-user visibility, not a supplied agent identity.
- Large documents: each observation retains the page offset/options and a digest of the full field value. Traversal bounded at 2000 visited nodes; page changes require fresh observation. Semantic search refuses to assert uniqueness on incomplete traversal. SHA-256 fingerprints compare unseen suffixes; secure fields have no fingerprint. Range edits validate full-value fingerprint, selection and requested bounds. Identical controls with identical public identity remain indistinguishable and this limitation is disclosed.
- Recipe run is an authenticated agent tool; no client execute-as RPC. Save/preview/delete are human management; run takes an immutable parsed copy and checks caller policy each step. Parameter substitutions are revalidated after rendering. Saved recipe edits do not alter an active run.
- Human activity: conservative 3-second same-app idle threshold. No claim of per-window attribution or continuous event capture; unavailable signals refuse guarded input. Native checks must show automated background AX operations do not reset hardware idle. Manual pause works independently. Same-app other-window activity conservatively pauses too.
- Gates: max 2000 visited nodes, 200 displayed controls/page by default, 50 queued agents, 30-second waits, 20 recipe steps, 50 recipes, 100 metadata history entries and 10MB preview cap. Cancellation must stop the next poll within 500ms plus any current bounded native read. Release aborts on any wrong-window capture, scope bypass, unexpected activation, failed test or placeholder. Total engineering budget assumption 20-40 days; parts stay bounded and no incomplete feature is advertised. Post-update requires exact revision/running/listener smoke checks.

## Changes made

Added shared typed selectors, conditions, scope and recipe contracts; pure semantic matching/condition/parameter logic; fail-closed persisted workflow store with latest-request revision handling.

Extended exact-window observation with identifiers, enabled/expanded state, app-menu opt-in, bounded paging and full-value SHA-256 fingerprints. Added bounded text-range reads/replacement/selection and typed widgets, exact-window capture and immediate same-app hardware-idle guard. Native fixture covers actual text edits, long suffix fingerprint, increment, menu discovery, capture, unchanged foreground/pointer and idle clock progression.

Added find_control, wait_window, verify_window, preview_window, read_text_range, control_queue and recipe tools; existing action expected conditions never repeat mutation. Server scope/operation epochs and final synchronous disclosure checks cover revoked operations, previews and postcondition state. Recipe runs use authenticated caller and normal action path.

Added workflow inspector/preview, selected-app/window grants, pause, queue status, recipe JSON review/save/delete and 100-entry metadata history. Stop stays above workflow controls. No typed text/images in new metadata history.

Independent implementation review found storage-revision, revocation/disclosure and text-range snapshot defects. Fixed at owners, with regressions. Queue tickets cleaned even on full queue. Live testing initially exposed unsupported CommonCrypto import (replaced by verified direct symbol binding) and field-specific selected-text limitation (range replacement uses validated full-value replacement). Two native runs observed pointer movement across long test intervals; individual mutation/no-global-input checks and subsequent full native fixture passed, so undisturbed desktop is required and no repeated-to-green claim is made.

Final automated check before last two pure boundary tests: 361 passed, 13 live-only skipped; typecheck/package preview passed. Native workflow fixture passed. Final exact summaries are recorded in release notes.

Final source verification: 363 tests passed across 22 files; 13 live-only tests excluded by normal suite. Client/server typecheck, package preview and diff checks passed. Expanded native fixture passed separately. Actual rendered panel checked with sample host boundary, not live customer data. Independent focused recheck closed the final postcondition disclosure finding and confirmed recipe timeout forwarding. No blocker remains within that review scope. Native child-attribute retrieval cost, broad app compatibility, and full assistive-technology verification remain explicit limits, not passing claims.

## Open questions

No user question under autonomous execution. Platform capability failures remain implementation blockers, not permission to weaken the background contract or omit features silently.
