# Paseo-consistent computer approval card

- Status: approved for implementation under the requested approval/UI fix; full because a permission-decision surface changes
- Baseline: ad7e6f20a986c805b4535c38413c20831976c0f4; SDK @getpaseo/plugin 0.20.3
- Scope: client/approval-row.tsx, proposed client/approval-row.test.ts, server/plugin.ts, server/plugin.test.ts, targeted server/mcp.test.ts approval regression. No Paseo app source changes or permission-policy change.
- Subagents: independent plan and final code checks

## Context and problem

The plugin approval card uses custom 44px filled buttons and unspecified text sizes, unlike Paseo's chat permission surface. Paseo's native permission buttons use outlined surface1 controls, hover surface2, muted secondary labels and 14px normal interface type. [verified: client/approval-row.tsx:14-35; ../paseo/packages/app/src/agent-stream/view.tsx:1487-1535,1843-1912; ../paseo/docs/design.md:13,31-43]

The earlier missing-card report differs from the UI mismatch. The agent asked plain-chat permission before calling foreground tools; installed guidance says never fall back without permission but does not explain that Ask-mode tool invocation itself requests that permission. Latest audit contains list_windows followed later by open_app, which matches the new screenshot showing the card after a plain-chat response. This is a guidance ambiguity, not proof of a broken approval renderer. [verified: server/plugin.ts:60; server/mcp.ts:519-536; metadata-only local audit and both supplied screenshots]

## Goals / Non-goals

Match the host permission-card hierarchy and interaction states. Preserve Allow once, Allow app this turn where applicable, Deny, pending/busy/error and all resolved states. Keep all labels and full action text accessible and wrapping on narrow layouts. Correct guidance so an already-requested task that requires foreground access uses the tool's Ask approval flow rather than asking an extra plain-chat question. Auto/Bypass must not infer permission to interrupt the user's screen from this guidance change.

Success: component tests prove exact decision payloads, one in-flight decision, disabled/resolved/error behavior and host-style geometry; rendered wide/narrow dark/light previews inspected. Guardrail: no mode/scope/rate/Stop/timeout changes and no click without approval in Ask. Check on 2026-12-10 at completion. No wider panel/settings redesign, private app imports, new SDK/dependency, automatic approval, default-focus/keyboard shortcut that could grant accidentally, or real Chrome interaction.

## What is true today

- ApprovalRow draws buttons via raw Pressable/Text; useMutation submits answerApprovalRpc with request/agent identity and scope. [verified: client/approval-row.tsx:10-38]
- Host permission cards use normal-weight title, 12px card padding/8px gaps, outlined actions with check/x icons, hover surface2 and pressed opacity. SDK lacks Button/PermissionRequestCard exports and exposes only color theme tokens, layout.compact/platform, Icon and higher-level composer/settings controls. [verified: host view paths above; node_modules/@getpaseo/plugin/dist/client/ui.d.ts; dist/contracts.d.ts:6-19; dist/client/contracts.d.ts:17-26]
- Therefore the plugin cannot reuse the private host component. Match this specific host timeline pattern with supported SDK exports and documented fallback constants; do not import app internals or invent a global button system.
- Server Ask action requests approvals before entering its native exclusive input block; open_app does not need a screenshot/working app. [verified: server/mcp.ts:511-544,1222-1232]
- Existing agent prompt is saved at creation; the opening hook previously returned early for resume/refresh/import. Launch-only appendSystemPrompt in SDK0.20.3 supports the correction on equipped existing sessions without rebinding seats or changing modes. [verified: server/plugin.ts:245-305 before change; server/plugin.test.ts:176-195; installed dist/server/lifecycle.d.ts:120-135]

## Options considered

| Aspect | Match host timeline pattern in plugin (chosen) | Import private host card | Keep filled custom buttons |
| --- | --- | --- | --- |
| Fit | Uses supported RN primitives and SDK Icon, no new contract | Forbidden runtime import boundary | Known visual drift |
| Tradeoff | Small owned adapter until SDK exposes native permission component | Breaks packaging/version independence | No development cost, unresolved request |
| Cost/risk | Assumption half day including render/tests | Requires host SDK change beyond scope | Confusing interaction hierarchy |
| Undo | Revert component/guidance, no data migration | Host dependency remains | Not a fix |
| Completeness | 9/10 pending rendered inspection | 3/10 unsupported | 2/10 |

RECOMMENDATION: match the existing native permission-card pattern without importing private app source.

## Decision

[decided] Use neutral outlined permission actions, not generic green CTA buttons. Match native card surface/border/8px radius/12px padding/8px gap, normal-weight 14px interface text (title line-height22, detail20), muted target/status. Wide layout actions wrap in a row; compact actions stack full width. Maintain 44px touch controls on compact/native and pointer-appropriate desktop controls via layout. SDK lacks host font/spacing/control-sizing tokens, so documented host constants stay local to this component rather than pretending to follow Appearance scaling; disclose that SDK limitation.

[decided] Supported SDK Icon provides Check/X and a scope icon. Busy state labels the selected choice as Sending..., disables all actions and marks busy semantics. Fixed label footprint where possible; no automated focus or decision shortcuts. Resolved cards show concise human-readable status with no actionable controls. Error is a readable inline alert; retry remains an explicit same choice while request remains pending. A synchronous useRef latch prevents duplicate submissions before mutation pending state rerenders; reset appropriately on identity changes, do not permit stale request callbacks to submit for a new card.

[decided] Add explicit Ask guidance: for a task already requested by the user that needs foreground app access, call open_app to let Computerise present Allow/Deny; do not require a separate plain-chat yes first. Denial/timeout/cancellation stops the action. Auto/Bypass foreground fallback still needs explicit user permission when the user requested background-only or non-disruptive behavior. No generic permission-to-use-all-apps assumption.

## Cost and scope

Assumption half day. Main risk is changing action behavior while restyling; payload and race tests are mandatory. Cut unrelated panel refinements first, never decision or accessibility checks. Blast radius one renderer and injected instructions; no persistence/schema/SDK changes. Existing action card data remains compatible. Revert files to undo; pending server approvals remain source of truth. Preserve all user/untracked work. Existing managed installation is v0.17.0; local main also includes unreleased display work, so do not publish/install all main silently as a UI-only patch. Deployment isolates this fix on released v0.17.0 as a patch release.

## Design

```text
Already-requested task needs foreground access
 -> Ask-mode tool call <-- changed guidance, not policy
 -> existing server approval request
 -> Paseo-consistent card <-- changed presentation
 -> explicit choice -> same answer RPC -> existing server rechecks -> input
```

Design sources: ../paseo/docs/design.md, host native PermissionRequestCard/PermissionActionButton and installed plugin SDK0.20.3 declarations; orchestrator design/ADAPTATIONS.md, impeccable/reference/polish.md and craft-floor.md. Host Operate design wins over expressive/animation suggestions. No visual embellishment or new theme colors.

Checklist: safe decision defaults unchanged; compatible data/RPC; no measurable latency impact beyond rendering; no new durable data; permission threat is accidental/duplicate grant mitigated by explicit labeled controls and latch; host color tokens, screen-reader labels/live status and touch targets preserved; no A/B test/new service; missing full host typography tokens noted; test long action/app labels, compact width, light/dark, pending/loading/resolved/error, rapid duplicate press and request replacement. Preview must not create real approval requests or expose production chat data.

## Risks and mitigations

| Risk | Mitigation/proof |
| --- | --- |
| Plain chat pre-approval remains tempting | Explicit mode-aware injected guidance, existing-session test |
| Double press submits contradictory answers | Synchronous latch and pending disable tests |
| Long labels overflow | Flexible text/action wrap, compact full width, render at320px |
| Terminal status looks actionable | Controls absent in resolved-state tests |
| SDK cannot inherit host font scaling/control sizing | Use documented local fallback, no false exact-token claim; follow up SDK only if requested |
| Main contains unreleased capabilities | Separate deployment scope decision; no implicit version bump/install |

## Acceptance criteria

- Given a pending card, native-style neutral outlined Allow/Deny choices call the existing RPC with exact identity and scope.
- Given app-scope unavailable, no turn-wide option is rendered.
- Given pending mutation/rapid repeated press, at most one request is submitted and all controls disable until outcome/error.
- Given denied/allowed/cancelled/timeout status, no decision control remains.
- Given failure, inline alert is readable and explicit retry does not auto-submit.
- Given an existing session reopened, Ask foreground guidance explains the tool-driven Allow/Deny path without authorizing Auto/Bypass foreground escalation.
- Given Ask open_app to an allowed dummy app, no native open occurs until Allow; Deny/timeout/cancel never opens it.
- Given wide/narrow/light/dark fixture, action/target text wraps without overflow and controls remain usable.

## Rollout and rollback

Red/green component/guidance tests, targeted endpoint tests, client/server typechecks, then isolated render preview with synthetic data only. Independent diff review before publication. No production app activation, mode writes or daemon restart. Local runtime update requires typecheck and explicit reviewed artifact scope; keep current installed version if source scope is not isolated. No data migration, rollback reverts renderer/guidance only. Unrelated universal coverage task remains unfinished.

## Parts

| File | Operation | Purpose |
| --- | --- | --- |
| client/approval-row.tsx | change | Host-style controls and interaction states |
| client/approval-row.test.ts | new | Decision/race/state/style regressions |
| server/plugin.ts, server/plugin.test.ts | change | Tool-driven Ask guidance, creation/reopen coverage |
| server/mcp.test.ts | change if gap found | Dummy-app Ask approval path proof |

- [x] Component tests red/green and native-style card implementation. Done: decision/state/race tests pass.
- [x] Guidance and Ask-path tests. Done: initial and existing sessions receive correction, policy assertions pass.
- [x] Typecheck, synthetic render checks and independent review. Done: actual results/limits recorded.

## Independent check

Pending.

Independent plan check found one blocking existing-session integration error and one must-verify test-harness gap. Both addressed: create keeps saved guidance while eligible resume/refresh/import requests append current launch-only foreground approval guidance; tests preserve other instructions, modes and seat semantics. Fast component tests use the existing deterministic hook/native boundary pattern; an additional real React/React Native Web/QueryClient browser harness mounts the actual component, with only RPC/icon host boundaries stubbed. Browser checks proved mutation-driven rerenders, one request from rapid conflicting presses, busy disable, inline failure/retry and acknowledged/sent disable. The preview uses already-installed Paseo workspace tooling, not a new dependency. Applied, not re-checked. Half-day estimate and completion check date clarified above.

## Changes made

None.

Component/guidance changes implemented. Initial targeted run showed four failures for filled buttons, duplicate submissions, compact layout and alert semantics; after changes the full plugin suite passed 554 tests, with 31 optional native cases not enabled, and both typechecks passed. Synthetic browser fixtures rendered at wide/320px, dark/light, long text and resolved state without horizontal overflow. Actual QueryClient interaction produced one exact approval call on rapid conflicting clicks, disabled controls while busy, explicit inline error on rejection, and Decision sent with disabled controls after success. No browser errors in final harness. Preview Icon was a host-boundary shim; production uses SDK Icon. No real approval or desktop action was performed. Final source review pending.

## Open questions

No functional/UI choice requires user input. Exact host generic Button/PermissionCard reuse and Appearance typography scaling are unavailable through SDK0.20.3 and are not fabricated. Release/install scope must not silently include unreleased desktop development.

## Final review and deployment scope

Independent code review found no blocking defect, one request-replacement state-isolation item and a timeout-fixture note. Both resolved: immutable request/agent fields are mutation variables; pending/error/success state is request-owned. Tests use the exact timed out contract. Follow-up source review found no remaining blocker. Actual React/Query browser test replaced A with B during A's pending response, confirmed B stayed enabled, A's rejection produced no B alert, and B Deny submitted B's identity. No browser errors or horizontal overflow in final synthetic fixtures.

Main-source tests passed 554 before the final request-owned test addition; final full count is recorded during publication. Patch deployment uses release/native-approval-0171 based on v0.17.0 with only renderer/guidance/tests and version metadata. Its initial full verification passed509 tests and typechecks; final versioned artifact is rechecked before release. No display/window/layout development is included. Existing plugin settings/modes/seats remain untouched. Runtime reload only, never daemon restart or real foreground action.

Final main-source verification: 555 tests passed, 31 optional native cases not enabled; client/server typechecks and whitespace check passed. Final isolated v0.17.1 verification: 509 passed, 27 optional native cases not enabled; typechecks and whitespace check passed. Old-guidance probe produced four intended failures (creation and existing-session resume/refresh/import), then reviewed source restored byte-for-byte. No desktop action or mode change performed. Synthetic real-React preview used existing workspace tooling and stubbed only host RPC/Icon boundaries; actual SDK icons were not visually revalidated inside the installed host before publication.
