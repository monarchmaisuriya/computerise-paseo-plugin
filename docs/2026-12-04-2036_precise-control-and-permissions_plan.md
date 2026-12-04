# Precise control and clear permissions

- Date: 2026-12-04 20:36
- Status: in progress (release verification); full, because permissions, persisted modes, desktop input, and user controls change
- Repos: computerise. Folders: server, shared, client, docs. Base: 0a9468f.
- Subagents: independent plan and release checks only.

## Context and problem

Desktop automation needs to make its permission level clear, keep input on its intended target, and report what was actually observed. Existing foreground control and plugin-owned approvals remain the starting point. The assignment includes implementation, Bypass mode, UI/UX improvements, commit, merge, release, local update, and a registry pull request. No implementation may silently weaken app blocks, capture masking, caller identity, Stop, or the exclusive lease.

## Goals / Non-goals

- Add an explicitly selected Bypass mode that requires no per-action approval, including modifier shortcuts. Never select it by default or include it in automatic mode cycling.
- Lowering Bypass to Automatic must interrupt running input and prevent a queued modifier shortcut from executing without approval.
- Clarify permission modes, setup health, scope, pending approvals, and stale screenshots in the existing themed native interface.
- Strengthen process identity in pointer post checks and check the keyboard receiver before every character.
- Preserve all existing tools and mode values. No incompatible removal.
- Success metric: all permission transition, Stop, blocklist, and UI-state regression scenarios pass before release. Check at release on 2026-12-04.
- Guardrail: zero newly permitted directly targeted actions on blocked apps in the regression matrix; existing tests remain green. Bypass permits global shortcuts, whose effects cannot be contained by direct target blocks. Its controls and documentation must warn about that limitation.
- Background operation is a separate gated engine investigation, not a claim this release can make without live proof. Do not introduce private window-server calls, a native build dependency, clipboard mutation, or a silent foreground fallback in this release.

## What is true today

- Modes have three values and default to Ask. [verified: shared/contracts.ts:4; server/policy.ts:7,152]
- Input actions ask in Ask mode; modifier key combos also ask in Automatic. [verified: server/mcp.ts:372-379,768-780]
- The final permission check only distinguishes Ask, so adding Bypass requires checking the current action's approval requirement again. [verified: server/mcp.ts:308-312,417]
- Pointer post checks compare bundle identity but not process identity. Typing rechecks the front app every 20 UTF-16 units. [verified: server/engine-scripts.ts:108-112,150-175]
- Panel readiness currently says Ready whenever not stopped, even before health is known. Its agent query is one unscoped page and excludes background agents. [verified: client/panel.tsx:25-35,60,90-102]
- Approvals, lease, modes, token authentication, and capture masking already have separate owners. [verified: server/approvals.ts; server/policy.ts; server/tokens.ts; server/mcp.ts:234-249,815-854]
- The latest base uses plugin SDK 0.19.1 but declares minimum Paseo 0.13. [verified: package.json:23; paseo-plugin.json:7]

```text
Agent -> authenticated tool -> mode/Stop/lease -> approval decision <-- changed
       -> fresh target checks <-- changed -> foreground engine -> observed result
Client -> validated mode RPC -> persisted control state -> panel/header <-- changed
```

Actors: the connected client selects modes; authenticated agents call tools; the engine alone posts desktop input. Agent-screen text remains untrusted data. Modes, seats, and audit entries persist; approvals, element tables, and lease are memory-only. Missing identity, invalid settings, changed targets, or canceled calls refuse input.

## Options considered

| Aspect | Incremental foreground hardening | Native background replacement |
| --- | --- | --- |
| Mechanism | Keep engine and policy; extend mode contract and identity checks | New native helper and window-targeted routing |
| Fit | Existing tests and distribution remain usable | Requires new lifecycle, packaging, and app compatibility validation |
| Cost | Estimated 1-2 focused workdays; limited scope | Estimated multiple workdays; substantial unknowns |
| Failure | Foreground still interrupts human work | Undocumented macOS routing may fail or steal focus |
| Undo | Return to previous release | Requires package and runtime rollback |
| Evidence | server/engine.ts; server/mcp.ts | Reference InputDriver.swift at 4cdb84ebf1be uses private window-server calls |
| Completeness for this release | 9/10 | 5/10 until live feasibility is established |

RECOMMENDATION: incremental foreground hardening because a background replacement is not yet supported by live evidence.

## Decision

- [decided] Bypass skips approval only. Keep identity, limits, app blocks, Stop, lease, and capture privacy unchanged.
- [decided] Permission order is Off, Ask, Automatic, Bypass. Selecting less access applies immediately; selecting more requires persistence first.
- [decided] Normal cycling never enters Bypass. Bypass is an explicit menu, panel, or slash-command selection.
- [decided] One shared mode-presentation definition supplies labels and explanations; server policy remains server-owned.
- [decided] Preserve existing foreground behavior and existing result prefix compatibility; explicitly explain that posted input is not verified intent.
- [decided] Keep the plan and worktree as implementation evidence. No deletion of existing work.

## Cost and scope

Estimate: 1-2 focused workdays, an assumption rather than historical measurement. Risk is highest at permission transitions and input delivery. Blast radius includes persisted mode files, status RPC schemas, header, panel, commands, tool execution, and docs. Rollback to v0.8.1 cannot parse a saved Bypass value; return all Bypass agents to Ask before rollback. Native background operation is cut first, never a privacy or transition test.

## Design

1. Safe defaults: Ask stays the default; Bypass is explicit. Invalid values refuse at schema validation. No unbounded settings.
2. Contracts: adding Bypass is compatible for existing saved files but older clients cannot consume the new value. Update client and daemon together; set the supported minimum to the SDK release actually validated. Never remove old modes/tools.
3. Quality: no approval rows for Bypass actions; Automatic modifier shortcuts still ask; Bypass-to-Automatic rechecks queued shortcut requirements. Controls have at least 44-point height and descriptive selected/disabled state.
4. Reliability: require green regression suite and typecheck. Abort release on wrong-target input, bypassed block, or stale permission execution. No persistent-data loss allowed in mode transitions tested by reopen.
5. Trust: authenticated agent -> server policy -> engine -> desktop is the boundary. Validate every input. Do not place text contents in the audit log. Bypass is not exemption from blocks or local app permissions.
6. Views: retain current client/server/shared runtime boundaries. Add only presentation helpers and tests, not another state store.
7. Observability: display actual mode explanation, readiness based on health, named lease holder, screenshot time, and activity target. Keep detailed server audit.
8. Accessibility/privacy: target WCAG 2.2 AA with native roles, readable themed text, selected/disabled semantics, wrapping, and 44-point controls. Screenshots remain memory-only after capture and clearly labeled historical. Sources: design/ADAPTATIONS.md; design/impeccable/WORKFLOW.md; reference/harden.md; reference/craft-floor.md under the orchestrator skill.
9. Experiments: no A/B rollout. Native background proof is deferred, not shipped partially.
10. Requirements: local Node/npm, installed locked packages, GitHub access, a local Paseo 0.19.1 daemon, desktop permission grants for live checks. If desktop access fails, do not claim live verification.
11. Edges: no agents, missing health, unknown Screen Recording, offline status, long names, background agents, pagination, repeated saves, pending approvals on mode changes, concurrent actions, and partial execution errors.
12. Callers: test command parser, header, panel helper, persisted control, MCP endpoint, and engine contract.
13. Margins: existing call/action limits and approval deadlines unchanged.
14. Growth: add background routing only after a scratch-app matrix proves targeting, cancellation, focus, and pointer invariants without undocumented fallback behavior.

## Risks and mitigations

| Risk | Likelihood | Impact | Mitigation | Detection |
| --- | --- | --- | --- | --- |
| Shortcut queued in Bypass runs after downgrade | Medium | High | Recompute approval requirement at final post check | Endpoint regression |
| Older client rejects Bypass | High if mixed versions | Medium | Update bundles together, document rollback | Local runtime check |
| Human pointer movement is misreported as dropped input | Medium | Duplicate-action risk | Explicitly distinguish posted input from verified effect in docs/results | Engine tests and wording review |
| Background agent omitted | Medium | Misleading controls | Workspace-filtered list with includeBackground and pagination | Query/state tests |
| Global input still affects a nonactivating panel | Unknown | High | Preserve foreground limitation disclosure; do not claim exact window keyboard routing | Live follow-up matrix |

## Acceptance criteria

- Given Bypass, when any supported input action or modifier shortcut runs, then no approval is created and all other checks still apply.
- Given Automatic, when a modifier shortcut runs, then an approval is still required.
- Given a queued unapproved Bypass shortcut, when mode becomes Automatic, then no key is posted.
- Given a blocked app or Stop, when a Bypass action runs, then no input is posted.
- Given Bypass saved, when control state reopens, then Bypass is preserved; lowering it interrupts the lease holder.
- Given no permission or unknown health, when panel renders, then it never falsely says Ready.
- Given background or many agents, when panel lists the workspace, then membership is complete and reflects server modes.
- Given pointer ownership changes to another process of the same app, when posting begins, then input is refused.
- Given a different front app during typing, when the next character would be posted, then typing stops.

## Rollout and rollback

Run baseline, red/green regressions, full suite, typecheck, package inspection, independent diff check, and local runtime validation. Commit explicit paths, merge the checked branch, publish a new minor release, update the local managed Git installation, then submit the exact revision for registry review. Do not edit managed installation files directly. Registry approval remains external and cannot be claimed complete when only a PR exists. Before rollback, select Ask for Bypass agents; install the exact previous revision and verify running status. If the client cannot read Bypass, disable the plugin using the CLI, back up its control.json, replace only bypass values with ask in that file, then install the previous revision and enable it. Prove the resulting control state reopens with Ask. Mixed-version clients must update before using Bypass. Keep original checkout's untracked plan untouched.

## Parts

| Files | Operation | Purpose |
| --- | --- | --- |
| shared/contracts.ts, shared/modes.ts (new), server/policy.ts, server/mcp.ts | Change/create | Permission contract, transition enforcement, presentation |
| client/commands.ts, client/mode-header.ts, client/panel.tsx, client/panel-state.ts (new), client/approval-row.tsx, client/settings-screen.tsx, index.client.tsx | Change/create | Clear, accessible controls and health |
| server/engine.ts, server/engine-scripts.ts, server/test-engine.ts | Change | Process post checks and per-character receiver check |
| Corresponding test files | Change/create | Red/green regressions |
| README.md, OVERVIEW.md, package.json, package-lock.json, server/version.ts, paseo-plugin.json | Change | Behavior, compatibility, release metadata |

### Permission controls
- [x] Add Bypass through schema, policy, commands, and status; endpoint tests prove shortcut behavior, blocks, Stop, persistence, and downgrade races.

### Interface clarity
- [x] Use shared mode descriptions; improve readiness, membership, approval feedback, and screenshot/activity context. Tests prove state helpers and mode presentation. Actual panel rendered with sample host boundary in light/compact and dark/wide; no 360px overflow; all measured controls 44px; radio checked state and a Bypass-to-Ask click verified. Screen reader and full keyboard-navigation checks remain unverified.

### Input boundary
- [x] Check pointer process identity and every typed character. Tests execute the fixed scripts with a simulated macOS boundary and assert zero posts on a changed process and the exact posted character count on a receiver change. Retain request-contract tests separately. Live suite attempted: 4 passed, 8 failed because the shell process lacks Accessibility. Do not claim real input validation passed.

### Ship
- [ ] Full suite/typecheck/package checks, independent review, local runtime check, commit/merge/release, local update, registry PR with exact revision.

## Independent check

Independent plan check: present as is; four findings answered fix. Global shortcut guarantee narrowed to direct targeting and a visible warning required. CLI/file recovery defined. Posting-boundary behavioral tests required. Applied, not re-checked.

Independent implementation check: no confirmed code blockers. Bypass warning-before-selection note fixed and re-read. Focused suite: 192 passed; typecheck passed. Must-verify runtime/accessibility validation remains open: real desktop input is blocked by missing Accessibility for the shell process; assistive-technology and full keyboard-navigation tests not performed. Installed plugin load verification is a separate release step. These gaps are explicitly disclosed, not accepted as passing checks.

## Changes made

Permission contract: explicit Bypass, rank-aware downgrades, current-mode shortcut recheck, shared labels and descriptions, command/header/panel support. Regression tests cover Stop, direct blocks, persistence, and downgrade races.

Interface: truthful readiness, background/paginated membership, readable agent names and activity context, historical screenshot labeling, radio permission controls, 44px targets, warning before Bypass selection, draft-save feedback.

Input: process identity carried into pointer post checks, receiver check before every character, explicit distinction between posted input and verified effect. Behavioral scripts tested against a simulated macOS boundary.

Verification: 290 full-suite tests passed with 12 live-only skipped; typecheck and package preview passed. Live test run separately: 4 passed, 8 failed due to missing Accessibility. Rendered panel checks used actual code and sample host data, not a native Paseo screenshot.

## Open questions

None for the scoped foreground release. Background replacement requires a separate measured feasibility result; it is not complete in this plan.
