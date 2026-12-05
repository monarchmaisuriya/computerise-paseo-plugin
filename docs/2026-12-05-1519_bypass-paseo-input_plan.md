# Operate Paseo in Bypass mode

- Date: 2026-12-05 15:19
- Status: in progress (release verification); full because input policy changes
- Repository: computerise; base 71887be26ec88c1aa2e5990ccab8bdd591c3d8ca
- Subagents: independent plan and final diff checks

## Context and problem

Bypass skips approval but still refuses input to Paseo. The requested behavior is to allow operating Paseo only when the calling agent currently has Bypass selected. The existing Paseo block prevents agents pressing their own approval controls. Relaxing it intentionally allows access to Paseo permission UI, composers and other privileged host surfaces; Bypass must no longer be presented as preventing self-approval. [verified: server/policy.ts:24-30; shared/blocks.ts:7; OVERVIEW.md:21]

## Goals / Non-goals

Allow Paseo mouse, keyboard, app opening and supported background/recipe actions in Bypass only. Ask and Automatic retain the built-in input refusal; Off still denies desktop calls. Explicit extra input/view blocks, enclosing-app rules, Stop, manual/human pause, scope and identity remain enforced.

Success: endpoint regression matrix allows intended Bypass Paseo operations with no approval rows and refuses lower modes; guardrail: zero newly allowed actions against another built-in blocked app. Check before release on 2026-12-05. Non-goals: unblocking terminals, credentials or System Settings; changing default modes; giving Bypass exemption from explicit blocks; using the plugin to approve its own tests or alter production settings.

## What is true today

- All app blocks reduce app and enclosing bundle identities to the strictest level. Paseo is currently forced no-input before extraNoView is considered. [verified: server/policy.ts:18-31]
- All input specs pass through requireInputAllowed during planning/execution; element targeting also checks it before reading the control. [verified: server/mcp.ts:377-378,433,477,873]
- Final execution checks current mode/epoch/turn before dispatch and mode lowering interrupts native input. [verified: server/mcp.ts:331-356,480-492]
- Bypass is opt-in; descriptions currently promise direct target blocks apply. [verified: shared/modes.ts:10-15]

Flow: authenticated agent -> current mode/Stop/scope -> mode-aware app block (changed) -> exact target -> final current-policy check (changed) -> existing engine.

## Options considered

| Aspect | Mode-aware owning policy (chosen) | Remove Paseo built-in entry |
| --- | --- | --- |
| How | Allow only the default Paseo no-input rule in current Bypass; preserve explicit blocks | Stop listing Paseo as blocked |
| Fit | One policy owner handles direct/helper targets and all action specs | Would also allow Ask/Automatic and miss hard-coded policy check |
| Cost/risk | Assumption: hours including tests/release; changed permission contract | Small diff but incorrect blast radius |
| Failure | Cached mode or missed final check | Self-approval becomes available outside Bypass |
| Undo | Prior version restores block; no schema migration | Requires restoring removed policy |
| Evidence | server/policy.ts; server/mcp.ts | shared/blocks.ts:7 plus server/policy.ts:26 |
| Completeness | 9/10 subject to checks | 3/10, does not meet requirement |

RECOMMENDATION: mode-aware owning policy, because permission depends on current agent mode, not removal of a global block.

## Decision

[decided] Add optional mode argument to blockLevel, defaulting to non-Bypass behavior for existing/read-only callers. Explicit extraNoView and extraNoInput take precedence for Paseo in every mode. In Bypass only, the Paseo built-in entry contributes none; helper apps inherit the same exception while all other enclosing app blocks remain strict. Other built-ins unchanged.

[decided] requireInputAllowed accepts agent identity and reads the current enforced mode itself. Callers never pass cached Bypass. Re-run after awaited pre-action reads and the final settings read, then synchronously recheck epoch/mode/turn immediately before spec.act. Permission withdrawal during preparation refuses with zero events. Already-posted effects cannot be undone, same as existing mode-change behavior.

[decided] Warn in shared mode description, panel/header selection, settings and docs: Bypass can operate Paseo including its own permissions and approval controls, so it is not a self-approval boundary. No additional prompt since Bypass is explicitly selected and the request authorizes this feature.

## Cost and scope

Assumption: a few focused hours, budget one working day. Files: policy and tests, common MCP checks and endpoint tests, shared/client mode copy and docs/version. No new service/dependency/settings or persisted format. Main risk: wrong policy precedence or stale Bypass. Rollback to v0.11.0 is compatible and restores unconditional Paseo input block; saved modes stay intact.

## Design

Safe default: default mode remains Ask; omitted policy mode cannot allow Paseo. Contract compatible optional argument; behavior changes only Bypass default Paseo rule plus ability to explicitly hide Paseo. Empty/unknown identities remain blocked. No new retry, timeout or concurrency mechanism. Existing Stop/lease/epoch and explicit scopes remain authoritative; final current-policy test covers downgrade/settings changes during waits. No data migration, telemetry, network or native API change.

Threats/controls/tests: self-approval is intentional residual risk disclosed before selection; other built-ins stay blocked (policy/endpoint tests); scope/Stop still deny (existing and new tests); mode/settings change between observation and input refuses (race tests); helper identities inherit strictest enclosing rule (policy tests). No claim to make a hostile command-capable agent safe.

UI copy only, preserves existing theme/native structure and 44px controls. Read design/ADAPTATIONS.md and impeccable/reference/craft-floor.md before copy edit. No new visual component or personal-data retention. Accessibility: labels describe wider access; no full conformance claim. Config/auth/outbound/dependencies/A-B/storage recovery: n/a, unchanged. Operational evidence: existing safe tool audit/activity and exact local runtime revision. Growth: no generic unblock switch.

## Risks and mitigations

| Risk | Consequence | Mitigation and detection |
| --- | --- | --- |
| Stale Bypass at execution | Input after downgrade | Current mode at each input check, final synchronous gate; race regression |
| Explicit blocks ignored | User block defeated | Precedence tests for Paseo and helpers |
| Other built-ins relaxed | Broader input access | Terminal/password/System Settings matrix |
| Self-approval UI reachable | Agent can operate host controls | Explicit warning; not described as prevented |

## Acceptance criteria

- Given Bypass and no explicit Paseo block, direct click/type/key/open/background press succeeds without approval.
- Given Ask/Automatic, Paseo input refuses without mutation; Off/Stop still refuse.
- Given explicit extraNoInput/extraNoView on Paseo or an enclosing block, Bypass refuses appropriately.
- Given another built-in blocked app, Bypass still refuses.
- Given downgrade or extra block during pre-action reads, final dispatch posts zero input.
- Given denied app/window scope, Bypass Paseo actions and recipes remain denied.
- Given Paseo helper identity, only default Paseo rule is exempt; independent stricter blocks still win.

## Rollout and rollback

Red/green tests -> full suite/typecheck/package/diff -> independent review -> commit explicit paths -> source PR/merge/release -> local managed update exact commit, verify running/listener -> original checkout fast-forward preserving untracked docs -> update existing registry PR. No live clicks in permission UI; endpoint tests use fake macOS boundary, existing native fixture verifies unchanged engine behavior if run. Release notes distinguish policy evidence from live Paseo UI testing. Rollback exact v0.11.0 restores built-in refusal with no state conversion.

## Parts

| File | Action | Purpose |
| --- | --- | --- |
| server/policy.ts, server/policy.test.ts | Change | Mode-aware default Paseo exception, explicit-block precedence |
| server/mcp.ts, server/mcp.test.ts | Change | Current-mode input policy and final recheck, endpoint/race coverage |
| shared/modes.ts, client/panel.tsx, client/mode-header.ts, client/mode-header.test.ts, client/settings-screen.tsx | Change | Honest Bypass warning |
| README.md, OVERVIEW.md, package.json, package-lock.json, server/version.ts | Change | Behavior contract and minor release |

- [x] Policy and endpoint red/green matrix with downgrade/explicit block counterexamples.
- [x] Copy/docs/version; final full suite/typecheck/package/independent check.
- [ ] Commit/merge/release/local update/registry PR with exact revision.

## Independent check

Independent plan check passed every rubric criterion, no findings. Independent diff check found no implementation blocker, one must-verify for final settings-read race coverage and one note for stale plan state. Both answered fix: added endpoint tests that replace settings and lower Bypass during the final settings read; both pass with zero input. Updated this completion record. Applied, not re-checked. Independent focused tests: 204 passed and typecheck passed before the two additional race tests.

## Changes made

Policy owner now accepts current mode, exempting only Paseo's default input block in Bypass. Explicit input/view blocks precede the exception. Enclosing identity strictness and other built-ins remain unchanged. All action/element paths resolve current agent mode and recheck fresh settings after pre-action reads, followed by synchronous epoch/mode/turn checks.

Updated panel/header/settings/shared warnings and public docs to disclose access to Paseo permission/approval controls. Default Ask unchanged; no state migration. Version 0.12.0 and sample-data interface image updated.

New direct/background Paseo tests observed failing against the old block, then passing. Added typing/key/open, lower modes, explicit blocks, helper hierarchy, scope, Stop and pre-action/final-settings race tests. Full suite: 377 passed, 13 live-only skipped. Typecheck/diff/package checks passed. Existing disposable-window native fixture passed, without live Paseo control actions. Actual panel rendered compact/light and dark using sample host data; warning present, no 360px overflow. No broad everyday-app or assistive-technology claim.

## Open questions

None under autonomous execution. Self-approval risk is an intentional disclosed consequence of operating Paseo in Bypass.
