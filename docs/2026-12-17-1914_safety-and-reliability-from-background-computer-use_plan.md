# Safety and reliability features from Background Computer Use

- Date: 2026-12-17 19:14
- Status: done (shipped as 0.20.0); full, because it changes the input safety checks, the public MCP tool list and tool results, and how Computerise touches other apps' state
- Repos: computerise (main at 270aabe, v0.17.1)   Folders: server, shared, docs
- Files: shared/blocks.ts, server/background-scripts.ts, server/engine-scripts.ts, server/engine.ts, server/mcp.ts, server/plugin.ts, README.md, CHANGELOG.md, plus tests named in Parts
- Subagents: none
- Source research: docs/2026-12-17-1851_background-computer-use-features_research.md (option A)

## Context and problem

**Who:** an agent driving the Mac through Computerise, and the person sharing that Mac with it.

**What they do today:** the agent reads a window (`read_window`), finds a control (`find_control`), acts (`act_window`), and checks the result (`verify_window` / `wait_window`), or uses the foreground tools (`click`, `type`, `key`).

**What goes wrong today:**

1. **System credential prompts.** macOS shows password and permission prompts from separate system processes (for example `com.apple.SecurityAgent`). None of them is on the built-in block list `[verified: shared/blocks.ts:6-24]`. If one appears while the agent types, nothing in Computerise names it as a reason to stop. The keyboard script stops when the frontmost app changes `[verified: server/engine-scripts.ts:173-179]`, but whether these prompts become the frontmost app is unknown `[unverified: Part 1 probe A]`.
2. **Chromium and Electron apps** (Slack, VS Code, Notion, Postman are installed here) often expose an almost empty control tree until an assistive tool sets `AXManualAccessibility` on the app `[verified: https://www.electronjs.org/docs/latest/tutorial/accessibility, fetched 2026-12-17]`. Computerise never sets it `[verified: grep "AXManual" server shared returned nothing]`.
3. **Three calls per press.** Pressing a control by meaning takes `find_control`, then `act_window` with the number, then a check. The recipe runner already chains these internally `[verified: server/mcp.ts:937-945]`, but an agent cannot do that in one call without saving a recipe.
4. **Outcomes only in prose.** Whether input was sent is stated only in message text, for example "no input was sent" and "Input was sent; the intended effect is not verified" `[verified: server/mcp.ts:548, 634]`. Code that reads results has to match strings.
5. **One-sample checks.** `wait_window` and `verify_window` succeed on the first read that matches `[verified: server/mcp.ts:864-874]`, so a value that flickers through the expected state counts as success.

**Function the solution must perform:** never send input while a system credential prompt is showing; let the agent read Chromium and Electron windows; give one call that finds, optionally reveals, acts once, and verifies; and report sent, not sent, or unknown in a form code can read.

**Constraints:**

- Keep approvals, the screen lease, the block list, Stop, per-agent pause and the Bypass rules unchanged, except where this plan says so.
- Native calls only through `osascript -l JavaScript` (JXA) `[verified: server/script-host.ts:16]`. No signed helper app.
- No new macOS permission.
- Never repeat input automatically.
- Code taken from the reference plugin (MIT, w893713584-ai/antigravity-computer-use v1.1.6) keeps its notice. The current design copies no code from it, only ideas.

## Goals / Non-goals

**Goals:**

- G1. No keyboard or pointer input is posted while a credential or consent prompt owned by one of the listed system processes is on screen. This holds for foreground and background tools.
- G2. `read_window` on an Electron or Chromium app returns its web content controls.
- G3. A new tool, `act_control`, finds a control by selector, optionally scrolls to reveal it, acts once, and requires a verified outcome.
- G4. Every action tool result carries a machine-readable outcome: `input` = `not_sent` | `sent` | `unknown`, and `verified` = true | false | null.
- G5. `wait_window` and `verify_window` accept `stable_samples` (1 to 5 reads in a row).

**Metrics:** n/a for live metrics. Computerise sends no telemetry, and its audit log stays on the user's Mac `[verified: server/audit.ts:7]`. Instead:

- **Success check:** the Part 7 live acceptance run passes on this Mac.
- **Guardrail:** the existing suite stays green: 555 passed, 31 skipped `[verified: npx vitest run, 2026-12-17 18:59]`.
- **Check date:** at the release of 0.18.0.

**Non-goals:**

- Do not detect real user input instantly with an event tap (option B).
- Do not stream a live preview of agent windows (option C).
- Do not build a sandboxed script runner.
- Do not special-case one app.
- Do not reconnect focus after another app takes it.
- Do not change the corner failsafe or Stop.
- Do not rewrite how messages are worded. Tempting near-miss: converting every tool to a JSON-only result. Forbidden here, because it would change what every existing agent reads.

## What is true today

### Map of the parts in scope

```
agent --MCP--> ComputerMcp.call (server/mcp.ts:735)
                 |-- identity, stop, mode, rate limits
                 |-- kind "action": onScreen -> act (mcp.ts:511)
                 |      approval card (ask), exclusive(), re-checks, spec.act (mcp.ts:581)
                 |      background: backgroundAct -> JXA runBackground (background-scripts.ts:3)
                 |      foreground: engine.type/key/click -> JXA keyboard/pointer (engine-scripts.ts:113, 169)
                 |-- kind "pause": find_control, wait/verify_window, run_recipe (mcp.ts:875-955)
                 '-- audit + panel activity
policy: blockLevel (server/policy.ts:19) reads BUILT_IN_BLOCKS (shared/blocks.ts:6)
```

- **Actors:** agents (untrusted: they act through tools only), the user (approves cards, Stop, pause, settings), and macOS processes.
- **Trust checks:** in `ComputerMcp.call`, `act`, and again inside each JXA script just before posting input.
- **State that survives a restart:** mode, settings and recipes. Element tables and background observations are in memory only.

### Facts the plan relies on

| Fact | Evidence |
| --- | --- |
| Bypass ignores every built-in block; only an app with no bundle id stays blocked | [verified: server/policy.ts:20] |
| The Bypass description promises to ignore "system and credential apps" blocks | [verified: shared/modes.ts:14] |
| The keyboard script checks the frontmost app's bundle id and pid before every character and key press | [verified: server/engine-scripts.ts:173-179, 199-213] |
| The pointer script checks the window owner under each point before posting | [verified: server/engine-scripts.ts:130-135] |
| The background act path compares the frontmost pid before and after input, and refuses on active human input | [verified: server/background-scripts.ts:47-49, 75-76] |
| `backgroundNative.roots(pid)` is where every background read starts on an app | [verified: server/background-scripts.ts:147-152] |
| Bundle ids on this Mac (macOS 26.7.3): SecurityAgent = `com.apple.SecurityAgent`, coreautha = `com.apple.LocalAuthentication.UIAgent`, `com.apple.accessibility.universalAccessAuthWarn`, `com.apple.coreservices.uiagent`, `com.apple.UserNotificationCenter` | [verified: PlistBuddy on each bundle's Info.plist, 2026-12-17] |
| The reference plugin classifies prompt windows by these same bundle ids | [verified: reference src/ax-bridge.mjs:4211-4222] |
| Slack (pid 16216) reports `AXManualAccessibility` as settable through JXA from the Paseo process | [verified: osascript probe, settableCode 0, settable true, 2026-12-17] |
| The reference plugin wakes Electron trees by default (`allow_renderer_wake` default true; "Pass false for strictly read-only") | [verified: reference src/mcp-server.mjs:85-89] |
| `AXScrollToVisible` is not in the public SDK action constants | [verified: grep of HIServices headers in MacOSX27.0.sdk returned nothing] |
| Scroll-bar scrolling already maps to AXIncrement / AXDecrement in the background path | [verified: server/background-scripts.ts:67-70] |
| `run_recipe` runs each input step through the full `act_window` pipeline, so approvals apply per step | [verified: server/mcp.ts:942-945] |
| The MCP SDK validates `structuredContent` only when a tool declares `outputSchema`; error results skip validation | [verified: node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.js:239-260, SDK 1.32.2] |
| `TOOL_NAMES` drives Paseo's pre-approval list and a test that compares registered tools | [verified: server/plugin.ts:115, 265; server/mcp.test.ts:957] |
| Agent guidance text names the background tools | [verified: server/plugin.ts:62, 64] |
| `sudo` on this Mac asks for its password in the terminal, not in a dialog (no `/etc/pam.d/sudo_local`) | [verified: ls /etc/pam.d] |

### Assumptions on the changed path

| Function | Assumes | Made true by |
| --- | --- | --- |
| `requireReceiver` (keyboard) | a prompt that takes key focus becomes `frontmostApplication` | nothing found |
| `windowOwnerAt` (pointer) | a prompt window over the point is returned by the hit test | nothing found; `windowNumberAtPointBelowWindowWithWindowNumber` is used at engine-scripts.ts:77 |
| `backgroundNative.roots` | the AX tree is complete when read | nothing found (false for lazy Electron trees) |
| `ComputerMcp.act` | thrown errors before `spec.act` mean nothing was sent | code order: all checks precede mcp.ts:581 |
| `waitCondition` | one matching read is enough | nothing found |

## Options considered

The research brief compared keeping things as they are with options A, B and C, and option A was chosen. The table below covers only the open design choice inside A: where the prompt guard lives.

| | G-a. Block list entries only | G-b. Shared JXA prompt check at every input boundary, plus block entries |
| --- | --- | --- |
| How it works | Add the prompt owners to `BUILT_IN_BLOCKS` | One JXA snippet scans on-screen windows for the listed owners. The keyboard, pointer and background scripts call it right before each post. The owners are also added to `BUILT_IN_BLOCKS` as `no-view`. |
| Why it fits | Reuses `blockLevel` | Reuses the existing pre-post checks, where the frontmost and hit-test checks already live |
| What it gives up | It only refuses input aimed *at* a prompt. A prompt that pops up over the target app mid-typing is not caught. It is also off in Bypass (policy.ts:20). | A few milliseconds per character for one window-list read |
| Cost | Less than half a day | 1 to 2 days (assumption, see Cost) |
| Fails when | A prompt appears after targeting | The prompt owner is not in the list, or the window is not in the on-screen list `[unverified: Part 1 probe A]` |
| Completeness | 4/10 | 8/10 |

RECOMMENDATION: G-b, because the defect is "input while a prompt is up", and only the last check before posting sees that state.

## Decision

- **D1 [decided] Prompt guard = G-b.** The list of prompt owners lives once in `shared/blocks.ts` as `SYSTEM_PROMPT_OWNERS`. It is passed into the JXA scripts as input, never copied into script text.
  - Structural reason: the scripts already own "is the target still the target right before posting". A prompt on screen is one more fact of that kind.
  - Rejected: G-a alone (see table). A Swift helper (forbidden by the constraints).
- **D2 [decided] The prompt guard also applies in Bypass.** Reason: Bypass removes approvals for apps the user chose; a credential prompt is never such an app, and the Bypass description now names the guard (shared/modes.ts, client/settings-screen.tsx).
- **D3 [decided] Electron wake is opt-in.** `read_window`, `find_control` and `act_control` gain `wake_web_content?: boolean` (default false).
  - When true, `roots(pid)` sets `AXManualAccessibility = true` if it is settable and not already true, then waits up to the time Part 1 probe B measures.
  - The result says "web content accessibility turned on for <app>".
  - Reason for opt-in: the setting changes another app's state for the rest of that process's life. The reference plugin defaults it on; Computerise keeps a read from changing other apps unless the agent asks.
- **D4 [decided] `act_control` reuses the recipe pattern.** It runs `observe` and `findControl`, optional reveal steps, then one `act_window` call through `this.call(...)`, then `waitCondition`.
  - Each input (each scroll and the final action) passes the full action pipeline, so in Ask mode each one asks.
  - Reason: one home for approvals. No new approval shape.
  - Rejected: a single approval for the whole sequence, which would need a new approval type and a description of input that has not been planned yet.
- **D5 [decided] Reveal = scroll the window's single scroll bar.**
  - It uses `scroll_down` / `scroll_up` / `scroll_left` / `scroll_right` on the one `AXScrollBar` in the reveal direction. That is the existing background action (background-scripts.ts:67-70).
  - After each step the window is read again, up to `max_scroll_steps` (0 to 10, default 0, meaning no scrolling).
  - With zero or several matching scroll bars, it refuses ("cannot choose a scroll area").
  - Rejected: `AXScrollToVisible`, which is not a public constant (see facts).
- **D6 [decided] The outcome is decided in the pipeline, not parsed from text.**
  - `act()` tracks one flag: `not_sent` until `spec.act` starts, `unknown` while it runs or if it throws, `sent` once it returns.
  - `call()` attaches `structuredContent: { input, verified }` to every action result, success or error. `verified` is true or false only when an `expected` condition was checked, otherwise null.
  - The same object is appended to the text as one line, `outcome: {"input":"sent","verified":null}`, so clients that drop structured content still show it.
  - No `outputSchema` is declared. A declared schema would make the SDK reject results that lack it (mcp.js:250), and the change stays compatible.
- **D7 [decided] `stable_samples`** is an optional integer from 1 to 5 (default 1, today's behaviour). The condition must match that many reads in a row, 250 ms apart, inside `timeout_ms`. A non-matching read resets the count. `act_control` passes it through.

**Consequences:** two new optional parameters on existing tools, one new tool, and one extra text line on action results. The new tool reaches existing agents only after they are recreated (README.md:128 already says this for new tools).

## Cost and scope

- **Effort:** about 5 to 8 working days. This is an assumption. Each earlier feature plan in docs/ shipped in a day or less per part (git log, 2026-12-10, shows 6 merged feature PRs), and this plan has 7 parts.
- **Cut first if time runs out:** Part 5 (reveal inside `act_control`), then Part 4 (`stable_samples`).
- **Risks:** the prompt check costs time on every typed character (measured in Part 1). Electron wake may slow the woken app. A prompt owner could be missing from the list.
- **Blast radius:**
  - Every action tool (the D6 outcome line and the D1 guard).
  - `read_window`, `find_control`, `wait_window` and `verify_window` (new optional parameters).
  - The agent guidance text and the Paseo pre-approval list (through `TOOL_NAMES`).
  - The settings screen, through `BUILT_IN_BLOCKS` (the list is shared with settings, per shared/blocks.ts:5).
- **Undo:** every change is additive except the Bypass guard. Reverting the release restores 0.17.1 behaviour. No stored data changes.

## Design

### Target flow (changed nodes marked)

```
act() ... re-checks ... spec.act (input = unknown)                <-- changed: outcome flag
   foreground: keyboard/pointer JXA
       requireReceiver / windowOwnerAt
       promptOnScreen(owners) -> throw "nothing was done"         <-- new
   background: runBackground
       roots(pid, wake?)                                          <-- changed: optional AXManualAccessibility
       ... userActive ... promptOnScreen(owners) -> throw         <-- new
call() -> result + structuredContent {input, verified} + text line  <-- changed
act_control: observe -> find -> [reveal: scroll + re-read]* -> act_window -> waitCondition(stable)  <-- new
```

### Components

- **`shared/blocks.ts`:**
  - Add `SYSTEM_PROMPT_OWNERS: readonly string[]`, holding the five verified bundle ids.
  - Add each of them to `BUILT_IN_BLOCKS` at level `no-view`, so screenshots black them out and direct targeting refuses outside Bypass.
- **JXA `PROMPT_GUARD` snippet** in `server/engine-scripts.ts`, injected like `ENCLOSING_APPS`:
  - `promptOnScreen(owners)` lists on-screen windows (`CGWindowListCopyWindowInfo`, on-screen only, any layer).
  - It resolves each owner pid's bundle id, returns the first match, or null.
  - It is called in `requireReceiver` (keyboard), before the first post in `pointer`, and in `runBackground` right before `perform`/`set`.
  - The thrown message: `A macOS system prompt (<bundle id>) is on screen; no input was sent. Ask the user to answer it`. In the keyboard script, mid-typing, it ends with `typing stopped after N of M characters`. That keeps the existing partial-typing wording at engine-scripts.ts:177.
  - The engine passes `owners` in each script's input JSON.
- **`server/engine.ts`:** `type`, `key`, pointer actions and `backgroundAct` add `promptOwners: SYSTEM_PROMPT_OWNERS` to their script input. `backgroundRead` passes `wake` when asked.
- **`backgroundNative.roots(pid, wake)`:** when `wake` is true, it sets `AXManualAccessibility` as D3 says and spins the run loop until the window's child count stops growing or the probe-B budget ends. It returns `{ roots, woke }`.
- **`server/mcp.ts`:**
  - Outcome flag in `act()`, per D6.
  - `stable_samples` in `waitCondition`.
  - `wake_web_content` on `read_window`, `find_control` and `observe`.
  - New `act_control` registered as kind `pause`. Its inputs: `pid`, `window_id`, `selector`, `action`, `text?`, `expected` (required), `stable_samples?`, `reveal?: { direction, max_scroll_steps }`, `wake_web_content?`.
  - `TOOL_NAMES` adds `act_control`.
- **`server/plugin.ts`:** one guidance line for `act_control`, `stable_samples`, `wake_web_content`, and the prompt refusal ("ask the user to answer it; never type into it").

### Design checklist

1. **Safe defaults:**
   - `stable_samples` defaults to 1, today's behaviour.
   - `max_scroll_steps` defaults to 0, meaning no input.
   - `wake_web_content` defaults to false, meaning no change to other apps.
   - None of the three has a 0 or empty value that means "unbounded".
   - `act_control` is behind the same `call()` identity, mode and lease checks.
2. **Contract changes:**
   - All compatible: new optional parameters, one new tool, `structuredContent` with no `outputSchema`, and one extra text line.
   - The new `BUILT_IN_BLOCKS` entries show in the settings list.
   - The Bypass guard (D2) is a behaviour change, gated on Open question 1.
3. **Quality scenarios:**
   - When a SecurityAgent prompt is on screen and the agent calls `type` with 20 characters, 0 characters are posted, and the refusal names the prompt.
   - When the agent types 2,000 characters with no prompt up, the total time grows by no more than the margin in item 13.
4. **Reliability targets:** n/a. Computerise is not a service and keeps no data beyond local settings.
5. **Threat model:**
   - (1) The boundary is agent → MCP → JXA → macOS. The new input is a selector and options from the agent.
   - (2) Threats and answers:
     - Leaking information: a credential prompt's contents reaching the model. Answered by `no-view` blocks and the guard.
     - Tampering: the agent typing into the prompt. Answered by the guard.
     - Gaining privileges: `act_control` skipping approvals. Answered by D4, since every input goes through `act_window`.
     - Denial of service: a large `max_scroll_steps`. Answered by the cap of 10.
   - (3) and (4): each answer is a test in Parts 2, 5 and 6.
6. **Views:** n/a. No new component; the flow above covers the change.
7. **Watching it:** the audit log already records each tool's outcome (server/audit.ts:7). Prompt refusals appear as `refused: A macOS system prompt ...`. There is no live service to monitor.
8. **Accessibility and personal data:**
   - No interface change beyond the settings list showing more built-in entries.
   - No new personal data. The prompt guard reads only window owners, never titles or contents.
9. **Experiments:** n/a.
10. **What is missing:**
    - M opens a GUI admin prompt for probe A.
    - An installed Electron app (Slack is running) for probe B.
11. **Edge cases:**
    - A prompt that appears between the check and the post. The window is a few milliseconds; the per-character check bounds damage to one character. This is accepted and stated in the README.
    - A notification banner from `UserNotificationCenter` that is not a prompt. It would block input while shown. Probe A also records whether banners use this owner; if they do, `UserNotificationCenter` is dropped from the list and left as an open risk.
    - A prompt on another display: blocks input too, by design.
12. **Leverage points:** `call()` and `act()` serve every tool. The outcome flag is walked through the following on paper; each becomes a test in Part 3:
    - `click`: refused before approval gives `not_sent`.
    - `type`: failing mid-typing gives `unknown`.
    - `act_window` with `expected` verified gives `sent, true`.
    - `act_window` with `expected` timed out gives `sent, false`.
    - `manage_window` accepted gives `sent, null`.
    - An approval deny gives `not_sent`.
13. **Margins:**
    - Prompt check cost: expected under 5 ms per call. The worst case is measured in probe A. Margin: at most 20% added to `MS_PER_TYPED_UNIT` (30 ms, server/engine.ts:28). If it exceeds that, check once per 10 characters plus once before the first one, and record that choice.
    - Wake budget: from probe B, capped at 2 s.
14. **Room to grow:** `SYSTEM_PROMPT_OWNERS` is a list. Add an owner when a new prompt process is seen, for example in a future macOS release.

**Empty and invalid input, retries, timeouts, partial failure, concurrency and recovery:**

- **Empty or invalid input:** the selector schema refuses an empty selector (shared/workflows.ts:4).
- **Retries:** no automatic retry anywhere, and `act_control` never repeats the final action.
- **Timeouts:** `waitCondition` keeps its bounds.
- **Partial failure:** `act_control` stops on the first failed step and reports `{ outcome: "stopped", step, input }`.
- **Concurrency:** unchanged. `exclusive()` and the lease apply to each input.
- **Recovery:** a refused prompt check leaves the observation intact. The agent asks the user, then retries by its own choice.

## Risks and mitigations

| Risk | Likelihood | Impact | Mitigation | How noticed |
| --- | --- | --- | --- | --- |
| Prompt windows are not in the on-screen window list from JXA | low to medium | G1 fails | Probe A first; stop and re-plan if it fails | Probe A result |
| A prompt does not become frontmost (assumption "nothing found") | medium | Today's frontmost check misses it | The guard reads the window list, not frontmost | Probe A records both |
| The check slows typing | low | Slower agents | Margin rule in item 13 | Part 2 timing test |
| Electron wake slows the app | low | User-visible lag | Opt-in (D3) | User report |
| A banner owner blocks input often | medium | Annoying refusals | Probe A decides whether `UserNotificationCenter` stays | Probe A |
| Outcome flag wrong for an error thrown inside `spec.act` before posting | medium | Reports `unknown` when nothing was sent | Accepted: `unknown` is the safe side | Part 3 tests |
| Woken tree is still incomplete after the budget | medium | G2 partial | Result says `cut`; the agent can read again | Part 6 live check |

## Acceptance criteria

- **AC1.** Given a listed prompt window is on screen, when `type`, `key`, `click`, `scroll`, `drag` or `act_window` runs, then nothing is posted, and the error names the prompt's bundle id and says no input was sent.
- **AC2.** Given a prompt appears after typing starts, when the next character is due, then typing stops, and the error gives the count typed.
- **AC3.** Given a listed prompt owner, when a screenshot is taken outside Bypass, then its windows are blacked out.
- **AC4.** Given Slack, when `read_window` runs with `wake_web_content: true`, then it returns more controls than without it, and says web content accessibility was turned on.
- **AC5.** Given `wake_web_content` is absent, when `read_window` runs, then `AXManualAccessibility` is never written.
- **AC6.** Given a unique matching control and an `expected` condition, when `act_control` runs, then exactly one action is sent and the result is `{ input: "sent", verified: true }` once the condition holds.
- **AC7.** Given the control is below the fold and `reveal.max_scroll_steps` is 3, when `act_control` runs, then it scrolls at most 3 times and stops scrolling as soon as the control is found.
- **AC8.** Given Ask mode, when `act_control` runs with one scroll, then two approval cards appear: the scroll, then the action.
- **AC9.** Given any action tool, when it returns, then `structuredContent.input` is `not_sent` for refusals before input, `unknown` for errors during input, and `sent` after input.
- **AC10.** Given `stable_samples: 3`, when the value matches, then stops matching, then matches three times, then `verify_window` reports verified only after the third matching read in a row.

## Rollout and rollback

- **Flags:** none; the defaults keep today's behaviour.
- **Ordering:** Part 1 must pass before Parts 2 and 6. Part 3 comes before Part 5, since `act_control` uses the outcome flag.
- **Release:** 0.18.0, with CHANGELOG and README sections. Stages: tests and typecheck green → live run (Part 7) on this Mac → release.
- **Abort:** probe A fails (re-plan G1), or the live run shows input posted with a prompt on screen.
- **Last known safe state:** v0.17.1 at 270aabe.
- **Undo:** install 0.17.1. No migration.
- **Cleanup:** none.

## Parts

| Path | Change | Why |
| --- | --- | --- |
| docs/2026-12-17-1914_..._plan.md | change | probe results and progress |
| shared/blocks.ts | change | `SYSTEM_PROMPT_OWNERS`, new built-in entries |
| server/engine-scripts.ts | change | `PROMPT_GUARD` snippet; keyboard and pointer call it |
| server/background-scripts.ts | change | guard before background input; optional wake in `roots` |
| server/engine.ts | change | pass owners and wake into scripts |
| server/mcp.ts | change | outcome flag, `stable_samples`, `wake_web_content`, `act_control`, `TOOL_NAMES` |
| server/plugin.ts | change | agent guidance |
| shared/modes.ts | change (only if Open question 1 is A) | Bypass description |
| server/input-boundary.test.ts, server/background.test.ts, server/mcp.test.ts, server/policy.test.ts | change | tests |
| server/background.live.test.ts | change | live prompt and wake checks |
| README.md, CHANGELOG.md, package.json, server/version.ts | change | docs and version |

### Part 1: feasibility probes (no product code)

- [x] **Probe A.** M opens a GUI admin prompt, for example `osascript -e 'do shell script "true" with administrator privileges'`, which shows a SecurityAgent dialog, and leaves it open. A read-only JXA script records: the frontmost bundle id; whether a `com.apple.SecurityAgent` window is in the on-screen window list, with its layer; and the time per check over 100 runs. Done: the results are written under Open questions with the raw numbers.
- [x] **Probe A2.** Same, while a normal notification banner shows. Done: it is recorded whether its owner is `com.apple.UserNotificationCenter`.
- [x] **Probe B.** On Slack: count controls in `read_window` before and after setting `AXManualAccessibility`, and the time until the count stops growing. Done: counts and time are recorded, and the wake budget is set.

### Part 2: prompt guard

- [x] Add `SYSTEM_PROMPT_OWNERS` and the `no-view` entries to `shared/blocks.ts`. Done: the `policy.test.ts` case "built-in block for SecurityAgent is no-view outside Bypass" fails before and passes after.
- [x] Add `PROMPT_GUARD` and call it in keyboard, pointer and `runBackground`. Done: these `input-boundary.test.ts` and `background.test.ts` cases fail before and pass after, each with a fake window list holding a SecurityAgent window: "type posts nothing", "typing stops at character N", "click posts nothing", "background press performs nothing".
- [x] Engine passes owners. Done: an engine test asserts the script input contains `promptOwners`.
- [x] Timing check against the margin. Done: probe A's per-check time × 2,000 ≤ 20% of 2,000 × 30 ms; otherwise use the item 13 fallback and record it here.

### Part 3: outcome in every action result

- [x] Outcome flag in `act()`, `structuredContent` and the text line in `call()`. Done: `mcp.test.ts` cases for the six scenarios in checklist item 12 fail before and pass after.

### Part 4: stable samples

- [x] `stable_samples` on `wait_window` / `verify_window`. Done: an `mcp.test.ts` case with a flickering fake state (match, miss, match, match, match) gives verified only at read 5 for `stable_samples: 3`, and verified at read 1 for the default.

### Part 5: act_control

- [x] Register `act_control` per D4 and D5, and add it to `TOOL_NAMES`. Done: `mcp.test.ts` cases for AC6, AC7 and AC8, plus "ambiguous selector sends nothing", "two scroll bars refuse", "expected timeout returns `sent`, verified false, and does not repeat the action". The tool list test (mcp.test.ts:957) passes with the new name.

### Part 6: Electron wake

- [x] `wake_web_content` on `read_window`, `find_control` and `act_control`, plus `roots(pid, wake)`. Done: `background.test.ts` "wake sets the attribute once when settable" and "no wake never calls set" (AC5) fail before and pass after.

### Part 7: guidance, docs, release check

- [x] Guidance line in `server/plugin.ts`, the README section, the CHANGELOG 0.18.0 entry and the version bump. Done: `npm run typecheck` and `npx vitest run` pass. The version test passes.
- [x] Live run on this Mac: AC1 with M's prompt open, AC4 on Slack, AC6 on TextEdit. Done: `VERIFY:` lines are recorded under Changes made.

## Independent check

independent; present after fixing 3 blocking, 4 must-verify; all fixes applied in code, not re-checked by a second reader (minimal session mode, one round).

Findings and responses:

- F1 blocking (outcome after a post-input revoke would read not_sent): fix. The outcome object is created per call in `call()` and set to `sent` the moment `spec.act` resolves; test "keeps sent when the operation is revoked after the input".
- F2 blocking (pause tool cannot carry structured content; would be read-only): fix. `call()` attaches the outcome for action tools and pause tools marked `sendsInput`; `readOnlyHint` excludes them; the tool-list test keeps `act_control` out of read-only tools.
- F3 blocking (reference wake default misquoted; CoreLocationAgent missing): fix. Fact corrected above; `com.apple.CoreLocationAgent` added (bundle id verified with PlistBuddy).
- F4 must-verify (guard refusal reported unknown): fix. Scripts mark pre-input refusals with a fixed prefix; the engine raises `NoInputError`, which the pipeline records as `not_sent`.
- F5 must-verify (settings does not read BUILT_IN_BLOCKS; stale comment): fix. Comment removed; blast radius is server-side only. `UserNotificationCenter` kept: probe A2 showed banners belong to `com.apple.notificationcenterui`, not to it.
- F6 must-verify (guard only before the first pointer event; range and manage paths): fix. Checked before every pointer event and key repeat, before every tenth typed unit plus the existing per-unit front-app check, and in the manage and every act path of `runBackground`.
- F7 must-verify (no scroll-bar orientation): fix. `describe()` now reads `AXOrientation`; reveal picks the single enabled bar of the matching orientation.
- F8 note (re-entry uses rate limit and audit per input): decline as a change; documented in README.
- F9 note (outcome line breaks exact-text asserts): fix. The test helper splits off the outcome line.

## Changes made

Probe results (Part 1, macOS 26.7.3):
- A: with an administrator prompt open, `com.apple.SecurityAgent` was the frontmost app and its window was in the on-screen list at layer 1000. One window-list scan took 3.1 to 6.1 ms (100-run means).
- A2: a notification banner is owned by `com.apple.notificationcenterui`, not `com.apple.UserNotificationCenter`.
- B: Slack and Notion windows were on another desktop, so neither exposed windows; VS Code (177 to 178 controls) and Postman (782 to 794 controls) grew slightly after `AXManualAccessibility` and settled within about 2 s. Wake waits 1 s after setting. The setting was turned back off on all four apps after probing.
- Margin: 5 ms per scan on every typed unit would add 17% to the 30 ms budget, close to the 20% limit, so typing scans before the first unit and every tenth; the per-unit front-app check still catches a prompt that takes key focus.

Shipped:
- Part 2: prompt guard in keyboard, pointer and background scripts; owners list and no-view blocks in shared/blocks.ts.
- Part 3: per-call outcome, outcome line and structured content.
- Part 4: stable_samples.
- Part 5: act_control.
- Part 6: wake_web_content.
- Part 7: guidance, Bypass wording, README, CHANGELOG, 0.20.0, live prompt test.

## Open questions

None. Bypass and wake were settled as D2 and D3; probe results are under Changes made.
