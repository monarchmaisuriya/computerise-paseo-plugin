# Unrestricted application access in Bypass

- Date: 2026-12-05 15:38
- Status: in progress (release verification); full because read/input authorization changes
- Repository: computerise, base 57c32c6cad600337d29c2e51310cbd8b20fa057d
- Subagents: independent plan and implementation checks

## Context and problem

Bypass currently skips approvals and permits Paseo, but still applies other app blocks, hidden-window masking and per-agent app/window scope. The required meaning is unrestricted app access while retaining human withdrawal and target integrity. [verified: server/policy.ts:18-31; server/mcp.ts:240-282,640,686-717]

## Goals / Non-goals

Bypass ignores built-in and user-added input/view app blocks and per-agent app/window scope, across foreground/background reads, discovery, previews, actions, range reads, verification and recipes. Leaving Bypass restores saved restrictions without altering them. Default Ask unchanged.

Retain Stop, manual pause, conservative human-activity pause, Off, cancellation/epochs, macOS permissions, exclusive lease, rate/size/time limits, exact target validation, secure-field value redaction and unsupported-action refusal. Retain the selected screenshotScope (display/front-app) as a capture composition preference, not an app block. Unknown/unidentifiable input targets remain refused. No promise of unsupported background keys/drag/canvas actions. No live sensitive app or approval-control interaction in tests.

Success: Bypass read/action matrix passes for dummy blocked/scoped apps with zero approval rows; guardrail: non-Bypass refusal and privacy tests remain green. Check at release on 2026-12-05. No persistent-data migration or new permission prompt.

## What is true today

- blockLevel reduces exact/enclosing identities; only Paseo has a Bypass exception. [verified: server/policy.ts:18-31]
- Scope checks exist at dispatch, foreground capture/input, background selection/readback and menu inclusion; these need one effective-scope owner. [verified: server/mcp.ts:240-241,418,472-486,640,699,710,829]
- Hidden capture windows are selected without agent mode, and foreground/background view checks also omit it. [verified: server/mcp.ts:270-282,415-419,689-717]
- Input final policy uses fresh settings and current mode followed by synchronous epoch/turn checks. [verified: server/mcp.ts:480-492]
- Mode changes revoke observations/running input. Common calls await audit after reading, so final read disclosure must also honor epoch/mode after that await. [verified: server/mcp.ts:331-344,628-653]

```text
Authenticated caller -> current mode / human withdrawal
                     -> effective app block + effective scope <-- changed
                     -> existing exact target/read/action
                     -> final withdrawal / disclosure check <-- changed
Saved restrictions remain unchanged and resume outside Bypass.
```

## Options considered

| Aspect | Mode-aware effective policy (chosen) | Delete restrictions from settings |
| --- | --- | --- |
| How | Bypass mode ignores app blocks and scopes at their owners | Remove saved blocks/scopes when enabling Bypass |
| Fit | Reuses blockLevel and centralized scope accessor; recipes inherit checks | Destroys saved choices and complicates restart/rollback |
| Cost/risk | Assumption: one working day incl. tests/release; many disclosure callers | Smaller initial diff, wrong behavior on mode downgrade |
| Failure | Missed read path or stale Bypass disclosure | Restrictions cannot resume |
| Undo | v0.12.0 restores previous Bypass restrictions, same files | Requires recovering settings |
| Completeness | 9/10 pending matrix/review | 2/10 |

RECOMMENDATION: mode-aware policy because mode selection must not rewrite durable restrictions.

## Decision

[decided] blockLevel(app, settings, mode) returns none for identifiable apps in Bypass regardless of built-in/user/enclosing block lists. Null own identity stays no-input. Default/omitted mode retains existing blocks. All agent-mediated view/input callers pass current enforced mode; host-user management inspection remains block-aware with omitted mode because it has no executing agent.

[decided] One effectiveScope(agentId) accessor returns undefined only in current Bypass, otherwise saved/invalid-deny scope. Replace raw scope use in all MCP policy paths including menu inclusion. Scope data and validation remain unchanged; manual pause is separately enforced in every mode.

[decided] Capture masking is mode-aware: Bypass omits hidden app rectangles and view refusals. The capture composition preference stays honored. Compare current mode and revocation state at completion; never return an unrestricted image/snapshot captured before a downgrade. Final disclosure after audit rechecks original operation epoch/current mode/cancellation for read/pause tools. Background/final outcome checks retain current policy.

[decided] Prominent warning before selection and in Bypass description: all apps including sensitive signed-in/system/credential apps may be accessed, app blocks/hidden rules/scope do not protect Bypass, model receives visible content, Stop/pause still work. Secure accessibility values stay redacted. Screenshots can still show visible sensitive content; no claim of secret pixel redaction.

## Cost and scope

Assumption: a focused working day maximum, not measured history. Files: policy, common MCP read/action/capture/scope gates and tests, shared/client warnings/docs/version. No new dependency/native code/data format. Blast radius covers all model-visible desktop tools. Rollback v0.12.0 restores restricted Bypass; existing saved settings/modes/scopes remain compatible. If a sibling disclosure cannot be proven, do not ship a partial exception.

## Design

Safe default Ask and default blocked policy unchanged. Public signatures remain compatible optional mode parameter. No config/enum migration. Read/input restrictions are mode-derived, never persisted as effective settings. Empty scope still deny-all outside Bypass; invalid store still denies outside Bypass. Stop/pause cancel in all modes; single-agent lease remains mandatory. Input/read failures have explicit no-result or unknown-effect messaging; no auto retry.

Threat/control/test mapping: intentional wider app access is warned before Bypass selection; stale unrestricted results denied by mode/epoch after waits; restrictions resume on downgrade tested with same saved store; outsider seat/auth unchanged covered by suite; secure text remains redacted at engine unchanged; wrong target/unknown app still refused; no change to macOS grants. Test with dummy app identities only, never real credentials. UI copy preserves native theme/controls, wrapping and 44px targets; design references are orchestrator design/ADAPTATIONS.md and impeccable/reference/craft-floor.md. New network/storage/A-B/native-runtime operations: n/a. Existing safe audit excludes typed text; no additional personal data retention. Captures remain private temporary bytes/bounded memory.

## Risks and mitigations

| Risk | Consequence | Mitigation/check |
| --- | --- | --- |
| One view path omits Bypass | Inconsistent full access | Discovery/read/capture/preview/range/recipe matrix |
| Downgrade while capturing | Newly restricted content returned | Original mode/epoch checked after asynchronous work and audit |
| Saved scope dropped | Wider access after Bypass | Mode-derived scope only; persist/reopen tests |
| Stop/manual pause ignored | Human loses withdrawal | Never exempt requireRunning/turn/epoch; endpoint tests |
| Misleading warning | Sensitive content reaches provider unexpectedly | Explicit all-app/hidden/scope warning before choice |

## Acceptance criteria

- Given Bypass, built-in/user input/view blocks and deny-all scope do not restrict identifiable app operations or discovery, with no approvals.
- Given Ask/Automatic, the same saved restrictions refuse input/hide protected windows; switching from Bypass restores them.
- Given Bypass screenshot/zoom, hidden app rectangles are not masked; front-app capture preference remains honored.
- Given downgrade/Stop/pause/cancellation/revocation during a read/capture/final audit, no unrestricted bytes/text or restored observation are disclosed.
- Given Bypass recipes/search/waits/ranges/previews, the effective policy is the same as single read/input calls; scope changes still revoke old operations.
- Given secure accessibility fields, raw values remain unavailable; limits/unknown identity/target integrity unchanged.

## Rollout and rollback

Red/green exception tests -> sibling privacy/withdrawal tests -> full suite/typecheck/package/diff -> native disposable fixture (engine unchanged) -> rendered warnings -> independent review/fixes -> explicit-path commit/PR/merge/minor release -> exact managed local update/running/listener -> original checkout fast-forward preserving untracked docs -> existing registry PR pin/warnings. No live password/system/approval mutations as proof. Rollback v0.12.0 no migration, restores former restrictions.

## Parts

| Paths | Operation | Why |
| --- | --- | --- |
| server/policy.ts, server/policy.test.ts | Change | Mode-aware unrestricted application policy |
| server/mcp.ts, server/mcp.test.ts | Change | Consistent effective scope/view/capture and withdrawal matrix |
| shared/modes.ts, client/panel.tsx, client/mode-header.ts, client/mode-header.test.ts, client/workflows-panel.tsx, client/settings-screen.tsx | Change | Explicit unrestricted warning and scope behavior |
| README.md, OVERVIEW.md, package.json, package-lock.json, server/version.ts, assets/screenshot.png | Change | Release contract and current sample UI |

- [x] Effective policy and tests (allow/refuse/current-mode behavior).
- [x] Read/capture/recipe/scope matrix and revocation privacy tests; warnings/docs/version.
- [ ] Independent check, full verification, release/local/registry operations.

## Independent check

Independent plan check found two blocking dependencies and one upgrade question. Answered fix: pending/failed manual pause now denies via paused() independently of effective scope; original operation epoch/signal/mode carried through automatic action reads and checked after every audit before disclosure, with cache/observation clearing on revocation. Added pending-save-failure and background/foreground audit-withdrawal tests.

Upgrade decision: preserve existing saved Bypass selections and immediately apply the confirmed unrestricted meaning. Persistent UI warning and release notes explicitly state existing Bypass agents gain broader access. Saved restrictions are neither removed nor changed and resume outside Bypass. This is intentional behavior, not an unreviewed migration.

Independent implementation review found queue yield/cancel intentionally self-revoke but final response was rejected; fixed by updating only that call's copied context epoch synchronously after its own withdrawal. Added successful-yield/cancel and old-observation invalidation tests. Two mismatched test assertions corrected without weakening disclosure checks. Independent re-check: no remaining blocking or must-verify in reviewed scope; 221 focused tests and typecheck passed.

## Changes made

Bypass now bypasses input/view app block classification for identifiable apps; effectiveScope ignores saved scope only in current Bypass. All agent view/input/discovery/capture/menu/preview/range/recipe paths use current policy. Host-user inspector retains its separate block-aware management behavior.

Manual pause has independent pending/failed-save denial. Original operation context flows through action readbacks; final audit/combined-result checks discard withdrawn content and clear observations/images, with explicit unknown-effect warning for already-sent input. Unknown app input, secure-value redaction, target integrity, macOS grants, rate/size/time limits and exclusive control unchanged.

Updated shared/panel/header/settings/scope copy and public docs for unrestricted access and broader existing-Bypass upgrade behavior. Version 0.13.0 and sample-data screenshot refreshed.

Verification: three new exception tests failed against old policy then passed. Full suite 388 passed, 13 live-only skipped; typecheck, package preview and diff checks passed. Native disposable background fixture passed; no live sensitive-app/system/Paseo approval interaction. Actual panel rendered compact/light and dark with sample host data; unrestricted warning visible and no 360px overflow. Independent review/re-check result above.

## Open questions

None. Unrestricted app access and retained withdrawal/macOS/target controls are confirmed. Secure text redaction and unsupported capabilities remain unchanged.
