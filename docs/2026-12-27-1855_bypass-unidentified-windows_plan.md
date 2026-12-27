# Bypass input to exact windows of apps without a bundle id

- Date: 2026-12-27 18:55
- Status: done; light, because the change widens one Bypass-only rule for tools already bound to an exact process and window, changes no stored data, and is undone by reinstalling v0.25.0
- Repos: computerise   Files: server/policy.ts, server/mcp.ts, server/engine.ts, server/engine-scripts.ts, server/plugin.ts, their tests, README.md, OVERVIEW.md, CHANGELOG.md, version files
- Subagents: none

## Task brief (confirmed)

1. **Goal:** in Bypass, an agent can act on an exact window of an app that macOS reports with no bundle id (for example a test app launched through `sandbox-exec`), and can open an app bundle Launch Services has not registered. Agents are told not to use foreground keys after a background read.
2. **Problem:** `manage_window` on such a window was refused with "Synthetic Native Check (unknown app) is blocked for input" (`~/.paseo/plugin-data/computerise/audit.jsonl`, 2026-12-27T13:13:24Z). `open_app` of the bundle's path failed with `LSCopyApplicationURLsForBundleIdentifier() failed` (same log, 13:11:34Z). A foreground `key` sent after `read_window` landed in Paseo (same log, 13:12:48Z, target `sh.paseo.desktop`).
3. **Done means:** in Bypass, `read_window`, `act_window`, `act_control`, `type_window`, `click_window`, `scroll_window`, `hover_window`, `drag_window`, `manage_window` and recipes act on windows whose app has no bundle id; foreground `click`, `type`, `key`, `move`, `drag`, `scroll` still refuse such apps; Ask and Automatic unchanged; `open_app` opens the resolved app by its path; agent guidance says background reads do not change the front app; tests fail before and pass after; `npm test` and type check pass; README, OVERVIEW and CHANGELOG updated; released as 0.25.1.
4. **In scope:** the files above. **Out of scope:** the Misa fixture; any change outside Bypass; foreground tools.
5. **Approved actions:**
   - [ ] Merge the PR from `fix/bypass-unidentified-windows` into `main` of `monarchmaisuriya/computerise-paseo-plugin`.
   - [ ] Tag `v0.25.1` on that merge commit and publish its GitHub release.
   - [ ] `paseo plugin update computerise --ref v0.25.1`.
   - [ ] In `~/Experiment/paseo-plugin-registry-0202`: branch `update/computerise-0251` from `upstream/main`, commit, push to the fork, open a PR to `getpaseo/plugins`.

## Context and problem

The Bypass rule "an app with no bundle id stays no-input" (`server/policy.ts:20`) was decided in `docs/2026-12-05-1538_unrestricted-bypass_plan.md:51`. It protects foreground typing and keys, which confirm the receiver by bundle id (`server/engine-scripts.ts:202-207`). The exact-window tools do not use the bundle id: the background script binds to pid, launch time and window id (`server/background-scripts.ts:100-102`), and `manage_window` compares the whole observed window (`:115-117` before this change). So for those tools the rule refuses without protecting anything.

A launcher that runs its program through `sandbox-exec` loses the bundle id: reproduced on 2026-12-27 with a test app launched four ways; only the two `sandbox-exec` launches reported `bundleIdentifier` null.

`open_app` resolves a name or path to a bundle (`server/engine-scripts.ts` `resolveApp`) and then runs `open -b <bundleId>` (`server/engine.ts:428-435`), which asks Launch Services to find the app again by id; an unregistered bundle in a temporary folder is not found.

## Design

- `blockLevel(app, settings, mode, target)` gains `target: "app" | "exact-window"` (default `"app"`). In Bypass, a null bundle id returns `"none"` for `"exact-window"` and `"no-input"` for `"app"`. Outside Bypass nothing changes. The rule stays in its one owner.
- `requireInputAllowed` passes `"exact-window"` when the action spec is `background` or `lifecycle`, `"app"` otherwise (`server/mcp.ts:471-474` and its callers).
- `openApp(app)` opens the resolved bundle path with `open -a <path>`; the path is the one whose bundle id the policy checked, must be absolute and end in `.app`. The bundle id check (`requireBundleId`) is kept.
- Guidance line in `server/plugin.ts`: `read_window` does not bring a window forward, so foreground `key`, `type` and `click` still go to the front app; use `type_window`, `act_window` and `click_window` for a window you read.
- Undo: reinstall v0.25.0.

## Acceptance criteria

- Given Bypass and a window whose app has no bundle id, when `manage_window`, `act_window` or `type_window` runs, then it is not refused for identity.
- Given Bypass and a front app with no bundle id, when `key` runs, then it is refused "blocked for input".
- Given Ask or Automatic, then a null bundle id is refused for every input tool.
- Given `open_app` of an app, then `open -a <resolved path>` runs.

## Parts

- [x] Policy, MCP and engine change with tests (red first).
- [x] Guidance, docs, 0.25.1, release steps.

## Independent check

Light plan with a one-rule change; checked in-session against the cited lines, partial.

## Changes made

- Red first: the new policy, MCP and engine tests failed (4 failures) before the change; after it `npm test` 679 passed, 35 skipped; type check clean.
- Live: a window app launched through `env -i` + `sandbox-exec` reported `bundleId: null`; `blockLevel` gave `none` for exact-window and `no-input` for app in Bypass; `backgroundRead` returned 2 elements; `manageWindow(restore)` returned accepted and verified with the front app unchanged.
- Live: `open -g -b dev.test.probe-outside` failed with `LSCopyApplicationURLsForBundleIdentifier() failed`; `open -g -a "<path>/Probe Outside.app"` started it.
- Decision log: the exact-window exemption is keyed on the action spec's `background` or `lifecycle` flag, the same flags that route those actions to exact-window binding, so the rule stays in `blockLevel` with one new parameter.

## Open questions

None.
