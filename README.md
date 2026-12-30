<img src="computerise.png" width="160" alt="Computerise logo">

Requires Paseo 0.23.0 or later.

# Computerise

Computer use for any Paseo agent on macOS. Computerise gives Claude, Codex, OpenCode, and other MCP-capable agents tools to see and control the Mac running the Paseo daemon.

Current release: **v0.29.0**. Computerise follows [Semantic Versioning](https://semver.org/); while the API is pre-1.0, minor releases may intentionally tighten configuration contracts.

## What it provides

- Screenshots and zoomed regions, optionally showing only the front app's windows
- Text accessibility snapshots for models that cannot consume images
- Click, move, or scroll a control by its snapshot number; refused if that control changed since
- A report of what changed in the front window's controls after every input action
- A `status` tool agents can call when tools fail, which works even while computer use is off
- Mouse clicks, movement, dragging, and scrolling
- Keyboard input and shortcuts
- App opening and foreground restoration
- Pointer position and short waits
- An optional screenshot returned with any input action (`screenshot: true`)
- One long-lived engine process, so each step takes milliseconds instead of a new process
- Per-agent `off`, `ask`, `auto`, and explicitly selected `bypass` modes
- Allow and Deny cards in agent chats, plus "Allow <app> this turn" for pointer actions; each waiting request also sends a Paseo notification naming the chat; tapping it opens the chat
- A one-agent-at-a-time screen lease
- Outside Bypass, built-in app blocks and inherited helper-app blocks; Bypass grants unrestricted app access
- Global Stop and Resume controls
- Accessibility, Screen Recording, and engine health in the Computer panel (**Tools > Mac permissions**, and at the top when one is missing), with buttons to open the matching System Settings pane, ask macOS for the Accessibility prompt, and check Screen Recording
- Audit logging that records typed character counts, never typed text

Plugins' helper workers, which run in Paseo's `plugin-data/<plugin>/workers` folders (summaries, memory capture), get no computer tools or note: they never use the screen. Quick Chats and other chats keep them.

## Requirements

- macOS
- Paseo 0.23.0 or later on the daemon and app
- **Accessibility** permission for Paseo
- **Screen & System Audio Recording** permission for Paseo

After granting Screen Recording, reopen Paseo. New agents receive the computer tools when they are created.

On a shared daemon, you can mark Computerise as required so the daemon refuses to start, or stops, without it: run `paseo plugin require computerise`, toggle **Required** in its menu under **Settings → Plugins**, or add `"required": true` to its entry under `plugins` in the daemon's `config.json`. This needs `pluginsEnabled: true`. To recover when it blocks startup, run `paseo plugin unrequire computerise --offline`.

If a provider's Paseo tool policy (`paseoTools.disabledTools`) blocks any computer tools, the Computerise settings screen lists them per provider, and agents of a provider that blocks `open_app` or takes no MCP servers get no foreground-approval guidance when their chats reopen.

## Use

In an agent composer:

```text
/computer ask
/computer auto
/computer bypass
/computer off
/computer status
```

The **Computer** button in the workspace header opens a review before applying a workspace mode change. The review names the mode and how many chats it changes, and lists each chat with its ID and its current and proposed mode; chats without the computer tools are listed and left as they are. Choosing a mode or opening its review makes no permission changes. Its label shows the shared mode (for example "Computer: Ask"), or "Computer: Mixed" when the chats differ, and its menu marks the shared mode with a check. `/computer` and the **Computer** workspace panel set one chat at a time. New agents start in ask mode; agents that had the computer tools before v0.5.0 stay off until you choose a mode, and a child of an agent that is off starts off. Ask mode requires approval for every input action; read-only screenshots and accessibility snapshots never ask. An approval waits up to **Wait for an answer** in the plugin settings (5 seconds to 30 minutes, default 1 minute); Codex chats, and chats created before v0.7.0, stop waiting after 55 seconds because their client gives up on the call. For clicks, moves, drags, and scrolls, **Allow <app> this turn** also allows later pointer actions in that same app until the agent's turn ends; typing, key presses, opening apps, and drags between two apps always ask. Key presses with cmd, ctrl, or option ask even in auto mode, because they can be another app's global shortcut. Requests still waiting when the turn ends, the agent closes, its mode changes, or the agent's tool call times out are withdrawn. Turning an agent off, or from auto to ask, interrupts the step it is running.

## Security model

Workspace-wide mode controls wait for every agent page, including after reconnect. They are unavailable while membership is incomplete or a page fails, rather than applying a mode to only the first page of chats.

Applying a workspace review binds the exact displayed chat IDs and current modes, including excluded chats without computer tools. The server reads all workspace chat pages again and validates the review inside the control store's write queue; stale membership or modes require an explicit refresh and review. Safer mode changes and Global Stop remain immediate and cannot be overwritten by an increase already saving. Persistence failures or a superseding safer change are reported as unconfirmed or superseded per chat, not as an atomic success. A lost response can leave an unknown result: refresh before trying again. Global Stop remains separate and needs no review.

New agents start in ask mode, so they can take screenshots and accessibility snapshots without asking; use `/computer off` for an agent that should not see the screen. Screenshots and accessibility snapshots are returned to the agent and therefore sent to that agent's model provider. If the saved modes cannot be read, every agent that already has the computer tools is set to off. While the plugin settings are invalid, tools that see or touch the screen refuse. Enabling desktop control weakens a provider's command or filesystem sandbox because the agent can operate signed-in desktop applications with the macOS user's permissions.

Ask mode helps prevent mistakes and prompt-injected actions, but it is not a security boundary against an already-hostile agent with arbitrary local command access. See [OVERVIEW.md](OVERVIEW.md) for the complete safety and data notes.

Screenshots capture the full main display by default. Turn on **Show agents only the front app** in the plugin settings to send only the front app's windows, at their real positions, with the rest of the screen black. Computerise refuses capture when a password manager is frontmost, and paints the windows of password managers and apps hidden in the settings black in full-display screenshots and zooms, including desktop-level windows such as Finder's desktop icons. A click, move, drag, or scroll is checked again right before it is posted, and does nothing if another app's window has appeared under it. An app inside a blocked app's bundle, such as the Passwords menu-bar helper, is hidden and blocked the same way as that app.

## Development

### Display-aware coordinates (development)

`status` lists active display IDs, global origins, logical sizes and scale factors. `screenshot` and `zoom` accept an optional `display_id`; omitting it keeps primary-display capture. Explicit screenshots report the selected image's global origin: add that origin to image-local point coordinates before pointer input. Zoom regions remain global logical points, while zoom image coordinates and OCR boxes are image-local pixels at the selected display's scale.

Pointer coordinates are global logical points and may be negative on displays left of or above the primary. Gaps between displays are not valid targets. Display-layout changes invalidate prior foreground observations and are checked again by the native input boundary; take a fresh screenshot or accessibility snapshot. Capture never silently falls back to another display. Existing app blocks, scope rules, masking, Stop and cancellation still apply. This development increment has synthetic multi-display coverage and real primary-display/mask-pixel checks; physical secondary-display and mixed-scale input are not yet certified.

### Optional text recognition

`screenshot` and `zoom` accept `ocr: true` to append locally recognized text from the same image already authorized by the capture policy. Calls without it are unchanged. The appended JSON labels its coordinate space `image-top-left` and includes image dimensions, `cut`, and observations with text, confidence and `[x, y, width, height]` frames. Zoom frames are local to the returned zoom image, not desktop coordinates. No actionable element numbers are created and no input is sent.

Recognition uses Apple's Vision framework locally, but returned text goes to the agent's model provider just like the image. Accuracy and language support depend on the host; confidence is not proof. Duplicate labels remain separate and an empty result does not prove a control is absent. Capture masking outside Bypass and all withdrawal checks still apply. Limits: 10 MiB encoded image, 40 million decoded pixels, 200 observations and 2000 UTF-16 units per observation; `cut` indicates bounded output. Recognition temporarily writes only the already-authorized image into private scratch storage and removes that exact file when processing ends. Errors are content-free. No compiler, new helper or additional permission is required at runtime.

```bash
npm install
npm test
npm run typecheck
npm run test:live   # switches the front app to TextEdit and back, and clicks once into a scratch TextEdit document
```

The project has separate client, server, and shared runtime boundaries:

```text
index.client.tsx  -> client UI
index.server.ts   -> daemon policy and MCP server
shared/           -> validated contracts and blocklist data
```

## Bypass approvals

Choose **Bypass** on an agent in the Computer panel and confirm the warning, choose **Bypass approvals** in the workspace header, or use `/computer bypass`. No input action asks for approval, including Command, Control, and Option shortcuts. Automatic mode still asks for those shortcuts. Bypass is never the default and normal mode cycling never enters it.

In Bypass, background clicks and gestures work without their settings switches, and an agent may make 300 actions and 600 calls a minute instead of 60 and 120. In every mode, one call scrolls up to 100 lines, repeats a key up to 100 times, types up to 2,000 characters and waits up to 30 seconds; longer calls would outlive the 55 seconds some agents wait for an answer.

A click on the menu bar belongs to the app whose item is there, so that app's blocks apply. A point where macOS reports no app is refused. Automatic clicks menu-bar items, including system ones such as Wi-Fi, without asking, as it does windows.

Stop, pause, cancellation, caller identity, the exclusive screen lease, rate limits, macOS permissions and exact-target checks remain enforced. Bypass ignores built-in/user app blocks, hidden-app rules and saved app/window restrictions, including Paseo permission controls and signed-in sensitive apps. Visible content returned to the agent goes to its model provider. Only use Bypass for an agent you trust. Changing Bypass to a lower mode interrupts its running input and rechecks queued shortcuts.

The panel distinguishes missing permissions from readiness, includes background agents across every list page, names the controlling agent, and labels screenshots as historical rather than live. Action results distinguish sending input from verifying the intended effect. Pointer input checks the process as well as the app immediately before posting; typing checks the foreground receiver before every character. Foreground input is still global and a nonactivating panel may receive keys without becoming the front app. This is not background window control.

### Keyboard coverage and target checks

Development `key` calls can opt into `layout: "current"` to resolve a printable shortcut against the active keyboard source. Omitted layout remains `physical-us`. Current mode preserves explicit modifiers and rejects a source change before each repeated event pair. This does not switch input sources or implement input-method composition. Unsupported printable mappings refuse; use `type` for text rather than guessing a physical key. Only read-only resolution has been physically verified on the current source; cross-layout key delivery remains unverified.

`key` supports F1-F20, Help, keypad names (`KP_Enter`, `KP_Add`, `KP_Subtract`, `KP_Multiply`, `KP_Divide`, `KP_Decimal`, `KP_Equal`, `KP_Clear`, `KP_0` through `KP_9`), punctuation names (`minus`, `equal`, `grave`, `comma`, `period`, `slash`, `semicolon`, `apostrophe`, `backslash`, `bracketleft`, `bracketright`), and shifted US ANSI symbols. Use `cmd++` or `cmd+plus` for Command-plus. These remain physical US-layout key presses; use `type` for Unicode text. Command, Control and Option combinations still require approval in Automatic mode, but not in Bypass.

Foreground typing and key presses retain the observed process ID and recheck it before each character or repeated press. A different process of the same app requires a new observation. This does not bind global keyboard input to one window, and process IDs can be reused after a process exits. Background text-range reads share the 120-second observation lifetime and one-agent screen lease; expired or revoked reads return no field text. These checks apply in Bypass too. Inspect uncertain outcomes before repeating input.

### Rollback from Bypass

Before installing an older release, change every Bypass agent to Ask. Older clients and releases cannot read the new mode. Update the daemon and connected app together before selecting Bypass.

If an older client cannot open the controls, disable Computerise with the CLI, back up its private `control.json`, and replace only mode values equal to `bypass` with `ask`. Keep all other fields intact. Install the previous revision, enable the plugin, and check its running status. The control file lives in Computerise's plugin-data folder under the selected Paseo home. Do not edit files inside the managed plugin checkout.

## Background native windows

### Explicit window lifecycle (development)

`list_windows` accepts `include_offscreen: true` to request additional public window-server candidates and reports their observed on-screen state. Listing a surface does not prove it can be controlled. `manage_window` takes an exact `pid`, `window_id`, and `action` (`restore`, `minimize`, or `focus`). This is an intentional window-state/foreground operation, not a fallback from `act_window`. Ask requires approval; saved scope and app blocks apply outside Bypass. Stop, cancellation and the one-agent lease still apply.

Minimized restore retains a previously unique accessibility reference, bounded to 256 identities in the current native host, and revalidates process launch/window identity and current accessibility membership. A minimized window never uniquely observed by this host may be unavailable. Closed/restarted/moved/ambiguous windows refuse rather than matching by title or choosing the first. Each mutation is sent once, followed by up to one second of read-only verification. Accepted and verified differ; focus is cooperative. No pointer, global key or clipboard fallback is used. Disposable native minimize/restore is verified here; cross-app focus and other-desktop compatibility remain unverified.

Use `list_windows` to discover native app windows, `read_window` with its `pid` and `window_id`, then `act_window` with an element number from that read. These tools do not activate apps, move the real pointer, send global keys, or change the clipboard. The original screen-coordinate tools remain foreground tools; use the new window tools when you want to keep working in another app. Existing agents need to be recreated to receive the additional tools.

Supported background actions are `press`, `set_value` (replace an editable value), `insert_text` (replace the observed selection, or insert at its cursor), and `scroll_up`, `scroll_down`, `scroll_left`, `scroll_right` when the control advertises a supported accessibility action. Scrollbars may expose increment/decrement actions; apps that do not expose scrolling refuse instead of using the real mouse. Arbitrary accessibility actions, minimized windows, and windows on other Spaces are not supported by this path; clicks, scrolls without a scroll control, hover and drag go through `click_window`, `scroll_window`, `hover_window` and `drag_window`, below.

The window is bound to its process launch identity, window ID, bounds, and a fresh control signature. A closed/moved window, restarted process, changed control value or selection requires another read. Observations expire after 120 seconds and clear on mode changes, Stop, turn end, or close. Ambiguous window matching refuses. Secure fields cannot be read or edited, and text editing refuses values longer than the 2000-unit observation bound. Identical replacement controls with identical public attributes cannot be distinguished.

Ask still requests approval for background input. Bypass skips approvals and ignores app blocks and saved scope; Stop, pause, identity, rate limits and the one-agent lease still apply. Reads never inspect the unrelated foreground app. Each accepted action returns the selected window's state, not a foreground snapshot. An accepted accessibility action is not proof that the intended task succeeded. An app can activate itself as a consequence of an action; the tool reports a focus/pointer change instead of hiding it or automatically retrying.

Run `npm run test:background-live` on macOS with existing Accessibility permission to build a disposable native fixture and verify background read, replacement, insertion, and checkbox press while measuring foreground and pointer. The fixture requires local Xcode Command Line Tools for tests only; the shipped plugin adds no compiler or native-helper dependency.

## Dependable window workflows

The Computer panel keeps its state, the agent using the Mac, Stop, and waiting approvals at the top. Below are four tabs: **Agents** (modes, pause, and app or window limits), **Live control**, **Activity** (recent actions and the last screenshot), and **Tools** (window check, recipes, and Mac permissions). Previews are historical, bounded to 10 MB, and are cleared by local privacy controls. No continuous screen recording is added.

### Find, wait, act, verify

- `find_control` resolves exactly one control by role, label, accessibility identifier, value, or enabled state. Ambiguous or incomplete trees refuse rather than choosing the first match.
- `wait_window` and `verify_window` poll read-only conditions (exists, absent, enabled, disabled, or value) with a bounded timeout up to 30 seconds. Neither retries input.
- `act_window` accepts an optional `expected` condition. It sends the action once, then reports verified, timed out, or unknown. An accepted action is not proof of the intended task unless the requested condition is observed.
- `read_window` accepts `offset`, `limit`, and `include_menus`. Traversal is capped at 2000 controls, with 200 shown by default. App-wide menus are unavailable under an exact-window grant.
- `read_text_range` reads up to 2000 UTF-16 units from an observed field. Full-value SHA-256 comparison protects unseen suffixes; values above 1000000 units cannot be fingerprinted for editing.
- Typed richer actions include show_menu, confirm, select, expand, collapse, increment, decrement, select_text and replace_range when the app supports them. Range is `[start, length]` in UTF-16 units; replacement requires explicit text (empty text deletes). No arbitrary accessibility action, global key or clipboard fallback exists.

### System prompts, outcomes, act_control and Electron apps

- **System prompts stop input in every mode.** While a window of a macOS password, authentication or consent prompt is on screen (`com.apple.SecurityAgent`, `com.apple.LocalAuthentication.UIAgent`, `com.apple.accessibility.universalAccessAuthWarn`, `com.apple.coreservices.uiagent`, `com.apple.CoreLocationAgent`, `com.apple.UserNotificationCenter`), Computerise posts no key, click, scroll, drag, background action or window change, including in Bypass. Pointer gestures and key repeats are checked before every event; typing is checked before the first character and every tenth after it, and stops at once if the prompt takes the front. The agent is told to ask you to answer the prompt. Outside Bypass these windows are also hidden from view. `npm run test:prompt-live` opens a real administrator prompt to check this; the command it authorizes is `true`.
- **Every input tool reports its outcome.** Results end with `outcome: {"input":"not_sent"|"sent"|"unknown","verified":true|false|null}` and carry the same object as MCP `structuredContent`. `not_sent` means nothing reached the Mac; `unknown` means input may have started; `verified` is set only when an expected condition was checked.
- **`act_control`** finds one control by selector, optionally scrolls its window's single vertical or horizontal scroll bar to reveal it (`reveal: { direction, max_scroll_steps }`, at most 10, default none), acts once, and verifies the required `expected` condition. Each scroll and the action are separate inputs through `act_window`, so each asks in Ask mode, counts toward the action rate limit and is audited. The action is never repeated.
- **`stable_samples`** (1 to 5) on `wait_window`, `verify_window` and `act_control` requires that many matching reads in a row, 250 ms apart.
- **`wake_web_content: true`** on `read_window`, `find_control` and `act_control` turns on a Chromium or Electron app's web accessibility tree by setting `AXManualAccessibility`, as Electron documents for assistive tools. It is off by default because the app keeps the setting until it quits. Apps that never built a tree for their window (or keep their window on another desktop) may still show few controls.

### Background clicks

- **`click_window`** clicks a point of a background window, without bringing it forward or moving your pointer. Outside Bypass it is off until you turn on **Background clicks** in Computerise settings; agents in Bypass need no switch. The agent first reads the window with `read_window` or `find_control` (a `preview_window` alone is not enough), then gives `x` and `y` as window-local points, which are the pixels of `preview_window`. `button` is `left` or `right`; `count: 2` double clicks (left only).
- **How it works.** The click goes to the app's process only (`CGEventPostToPid`), carrying the window number and the window-relative point. Two undocumented macOS calls are used: `CGEventSetWindowLocation`, and `SLPSPostEventRecordTo`, which makes the window its app's key window without activating the app; without them macOS drops the click. If a macOS update removes either call, every click is refused and nothing is sent.
- **Checks.** Before anything is sent: the point must be inside the window and land on a control of that window (not a covering window, not a password field), the window must not have moved or changed since the read, you must not be active in that app, no system prompt may be on screen, and Escape must not be held. Escape and prompts are checked again before the second click of a double click. After the click, the front app and pointer are checked unchanged.
- **Limits.** Tested live on TextEdit, covered by another app's window, on macOS 26. Chromium apps (Chrome, Electron) are not tested yet. If the script host is killed between button down and button up, the app may see the button as held until the next click.

### Background scroll, hover and drag

- **`scroll_window`**, **`hover_window`** and **`drag_window`** scroll by lines, move a virtual pointer, or drag with the left button at window-local points of a background window, without bringing it forward or moving your pointer. Outside Bypass they are off until you turn on **Background gestures** in Computerise settings, a separate switch from Background clicks; agents in Bypass need no switch. Use `scroll_window` where `act_window` has no scroll action, such as a canvas or a web page.
- **How it works.** Each event goes to the app's process only (`CGEventPostToPid`) with the window number and window-relative point, through the same undocumented calls as `click_window`. A drag first makes the window its app's key window; scroll and hover do not need it.
- **Checks.** The same as for clicks: a fresh `read_window`, every point (both ends of a drag) inside the window and on a control of it that is not a password field, the window unchanged, you not active in that app, no system prompt, Escape not held. Escape is checked before every event, system prompts before the first and every fifth. A drag stays inside one window, takes 10 steps, and if Escape or a prompt stops it midway, the button is released at the last point. After the gesture, the front app and pointer are checked unchanged.
- **Limits.** Tested live on TextEdit, covered by another app's window, on macOS 26: a 20-line scroll took about 0.5 seconds. Hover is covered by unit tests only, and Chromium apps are not tested. If Stop, a mode change, a cancelled call or the time limit arrives during a drag, the drag is asked to stop and has 0.5 seconds to release the button where it is before its script is ended; it reports how many steps ran. Only a drag stuck in a single macOS call for longer than that is ended without a button-up.

### Background typing, Escape, password fields and wider blocks

- **`type_window`** types text, or presses one key combination, into the focused control of a background window, posting keys to that app's process only (`CGEventPostToPid` with a private event source). It never brings the app forward, moves the pointer, or uses global keys. Before every key it checks that the app's focused window and focused control are still the ones in your latest `read_window`, that the control is not a password field, and that Escape is not held; system prompts are checked before the first key and every tenth after it. Use `act_window` with `focus` first when the control is `[focusable]` but not focused. Command, Control and Option shortcuts always ask. Background clicks are a separate tool, `click_window`, described below.
- **Escape twice stops everything.** Pressing Escape twice within a second while an agent holds the screen does the same as Stop: every agent stops until you resume in the Computer panel. A notification says why. An agent keeps the screen between its actions and while a card waits, so pressing Escape twice for another reason then stops it too. Escapes an agent sends with `key` are ignored, and so are yours while it sends them; one sent by another program counts as yours. A small process reads the state of the Escape key only, and sees no other key. It starts just after an agent takes the screen, so presses in that first moment can be missed.
- **Your input comes first.** Foreground clicks, pointer moves, drags, scrolls, typing, key presses and `open_app` are refused, in every mode, while you have used the mouse or keyboard in the last 2 seconds. This is checked before an app is brought forward and again right before the input. For 2 seconds after you allow an action on its card, your input does not hold it back. Input you make while a long action is already running does not stop it; hold Escape for that.
- **Escape stops agent input.** Holding the physical Escape key stops typing, key presses, pointer gestures, background actions and `type_window` before their next event.
- **Password fields.** Outside Bypass, foreground `type` and `key` are refused while the front app's focused control is a password field.
- **More built-in blocks.** More terminals (kitty, Alacritty, WezTerm, Hyper, Prompt, Termius, Tabby, Rio, Wave, Warp Preview) and password managers (KeePassXC, Dashlane, LastPass, Enpass, NordPass, RoboForm, Keeper, Proton Pass, Strongbox, older 1Password) are blocked outside Bypass, along with the macOS login window and authorization host, which also stop all input while on screen. Built-in bundle ids now match without regard to case, as Apple documents bundle ids as case-insensitive.
- **`act_window` actions** `scroll_to_visible`, `cancel`, `pick` (when the control lists them) and `focus` (when its focus is settable). Recipes and `act_control` accept them too.
- **`wake_web_content`** falls back to `AXEnhancedUserInterface` for apps such as Chrome that do not take `AXManualAccessibility`, and says which it set.
- **`act_window` names what changed** on the acted control (value, enabled, expanded, selection), or says it is gone. When the read after the action is partial, a missing control is reported as not found again rather than gone.

### Smaller previews and clearer reads

- **`preview_window`** returns the window at point size (half the width of a Retina capture, about a quarter of the image data) and accepts `ocr: true`, which returns window-local text boxes for apps that draw their own interface.
- **`read_window`** opens with how many controls take an action or input and how many text lines it found. When a whole-window read finds fewer than 3 controls, it says the app may draw its own interface and points to `wake_web_content` or `preview_window` with OCR.
- **`act_window` names new text** that appeared anywhere in the window after the action (a "Saved" note, an error banner), up to 10 lines, when both reads cover the whole window.
- **`type_window`** checks for system prompts before the first key and every tenth after it, as foreground typing does; focus, password field and Escape are still checked before every key. Its keys use physical US key positions.
- Typing into a password field in Bypass is refused if the agent left Bypass while the action waited.

### Capabilities and permissions

In **Tools > Check a window**, choose a window and press **Check controls** to see the capabilities its controls actually advertise. Inspection is not a guarantee that every control supports every operation. **Take a preview** returns only that window; a changed identity or privacy rule refuses the image.

In **Agents**, open **More** on an agent (**Show agents from other workspaces** lists the rest) and choose a window to allow only that exact process/window or only its app. You can also allow no windows, remove the limit, or pause the agent. Outside Bypass, restricted agents cannot use legacy foreground screenshot/coordinate tools because those cannot honor exact-window boundaries. Bypass ignores saved scope and app blocks; saved rules resume immediately when Bypass ends. A closed/restarted scoped window requires a fresh human grant. Host-user inspection is a human management surface, not execute-as-agent access.

Restrictions and recipes are stored in private `workflows.json` under Computerise plugin data. Missing file is initial unrestricted behavior. Outside Bypass, malformed or unreadable scope permissions deny desktop access; restore a valid backup before reloading. Bypass deliberately ignores application-scope denial, but never manual pause. Concurrent permission writes remain denied until the latest requested update succeeds. Before downgrading to a version without scopes, intentionally remove restrictions with the current version or leave Computerise disabled; an old version cannot enforce them.

### Live control

The **Live control** tab in the Computer panel starts one Codex agent for one window you pick. You type instructions, correct them while it works, and end the session there. It needs Codex installed and signed in, uses your Codex plan's fast tier (which uses the allowance quicker), and runs `gpt-6.1-terra`.

- **It acts without asking** in that window, including actions you cannot undo, such as sending or deleting. Command, Control and Option shortcuts still ask. Stop, Escape twice, pause, app blocks and the check for your own activity in the app still apply.
- **What is sent.** The window's text (up to 200 controls and 20,000 characters with each instruction, more if the agent reads further) goes to OpenAI and stays in the agent's Paseo chat. No screenshots are sent.
- **Corrections.** Sending while it works first cancels every action that has not run, then interrupts the agent, which reads the window again. An action already being sent may finish. Correct it in the tab: a message typed in its chat does not cancel actions first. If a message may not have arrived, the agent's actions stay cancelled until you send again or end the session.
- **Other tools are off.** Window text can carry instructions aimed at the agent, so it gets only `read_window`, `act_window` and `type_window`. Codex's shell, plugins, apps, browser, computer use, subagents, hooks and your configured MCP servers are switched off for it, and it runs in the macOS sandbox, which blocks other programs and every local port except Computerise's. MCP servers that Paseo or another plugin adds are removed before Codex sees them. Before a session, and again when Codex, its configuration or its MCP servers change, Computerise starts Codex the same way with a local stand-in for the model and reads the tools it offers. If anything else is there, the session does not start and the card names it. The sandbox does not restrict files or Unix sockets; the agent has no tool that opens either. A Codex command or home set for the provider in Paseo is refused if it differs from the one checked. Three Codex tools that only list or read MCP resources remain; Computerise offers no resources. Your Codex sign-in and configuration are not changed.
- **It ends with the plugin.** Reloading, updating or disabling Computerise ends the session, because nothing would restrict the agent after that. If the plugin process is killed instead, end the session from the tab once it is back; do not use the agent's chat while Computerise is off.
- **Limits.** One session at a time. Moving the mouse while it acts can make a step report an unknown result, and the agent then stops and says so. A dialog that opens as a separate window is out of reach. Apps that draw their own controls may not work. The sandbox command, `sandbox-exec`, is deprecated by Apple, and a Codex update can change its tools; in both cases a session does not start or reopen, rather than running unrestricted.
- **Measured** on one simple test window through this tab's calls: the first action finished in a median of 1.7 to 2.1 seconds in four runs of 10 instructions, and 40 of 40 corrections were followed. Real apps will be slower and less accurate.

To check the installed Codex after an update, run `COMPUTERISE_CODEX_LIVE=1 npx vitest run server/codex-isolation.test.ts`.

### Human priority and fair control

Manual pause blocks an agent even in Bypass. Foreground input is refused while you use the mouse or keyboard in any app. The background path also refuses input when hardware key/click/scroll idle clocks show activity within the last 3 seconds while the target app is foreground. It records no key contents. Same-app other-window activity conservatively pauses too; clicks in background windows cannot always be attributed and may not pause. Unknown activity state refuses input. Existing Stop remains the emergency control.

`control_queue` supports acquire, yield, cancel and status. Up to 50 agents wait FIFO, with bounded waits and one owner. Acquiring control never approves an action. Yield, lifecycle end and cancellation invalidate the old operation; uncertain input is never automatically resumed.

### Task history and recipes

Recent actions now retain up to 100 metadata entries, including target/window and accepted/verified outcome. Typed contents and preview images are not added to that history. Existing audit rotation remains in force.

Recipes are saved and reviewed in **Tools > Recipes** as validated JSON: up to 50 recipes, 20 steps, and 20 string parameters. Steps are act, wait, or verify with semantic selectors. `list_recipes` discovers definitions; `preview_recipe` substitutes validated parameters without desktop actions; `run_recipe` executes an immutable copy as the authenticated agent. Each action uses normal scope, mode, approval, limits and stale-target checks. The first error stops the recipe and reports completed steps; there is no automatic retry, rollback or restart resumption. Range actions remain interactive rather than recipe steps. Optional action-step conditions verify expected results before continuing.

These features do not make inaccessible canvas controls, arbitrary key chords, drag/hover or other Spaces safely automatable in the background. Unsupported behavior still refuses.

## Operate Paseo in Bypass

In Bypass mode, Computerise may click, type, press shortcuts, open apps, and use supported background controls in any identifiable app, including Paseo. An app macOS reports with no bundle id (for example a test app whose launcher runs its program through `sandbox-exec`) can be operated in Bypass only through the exact-window tools (`read_window`, `act_window`, `act_control`, `type_window`, `click_window`, `scroll_window`, `hover_window`, `drag_window`, `manage_window` and recipes), which are bound to its process launch and window id; foreground `click`, `type` and `key` still refuse it, because they confirm the receiving app by bundle id. Ask and Automatic still apply their saved app blocks and scopes.

Bypass can operate Paseo permission and approval controls, so it is not a self-approval boundary. Use it only for trusted agents. Stop, manual/human-activity pause, cancellation, identity, exclusive control, rate limits, macOS permissions and exact-target checks still apply. App blocks, hidden-app rules and saved scope do not restrict Bypass. Mode is checked again immediately before input; leaving Bypass restores restrictions, refuses queued unauthorized input and interrupts running steps.

This changes authorization, not app capabilities: background actions still require supported accessibility controls. No automated test clicks Paseo permission UI; endpoint tests use a simulated macOS boundary. Returning to v0.12.0 restores its narrower Bypass rules without changing saved modes or restrictions.

## Unrestricted Bypass access

Version 0.13.0 changes Bypass for both newly selected and already-saved Bypass agents. It grants all-app access without approvals, ignoring built-in and user-added input/view blocks, hidden-app masks and per-agent app/window scope. This includes terminals, system settings, signed-in credential apps and Paseo permission/approval controls. Visible sensitive content can reach the model provider; screenshots are not secret-pixel redaction. Use only for trusted agents.

Stop, manual pause (including a pause whose save is pending or failed), Off, cancellation, exact-target validation, single-agent control, limits and macOS grants remain enforced. Password-field accessibility values stay redacted and unsupported background controls remain unsupported. The display/front-app screenshot composition preference remains honored. Saved restrictions are never deleted and resume immediately outside Bypass. If an operation is withdrawn after input but before result delivery, no captured state is returned and the result warns that input may already have occurred; inspect before retrying.
