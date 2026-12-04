<img src="computerise.png" width="160" alt="Computerise logo">

Version 0.9.0 adds explicit Bypass approvals, clearer permission and readiness controls, process-aware pointer checks, and a keyboard receiver check before each character. Requires Paseo 0.19.1 or later.

# Computerise

Computer use for any Paseo agent on macOS. Computerise gives Claude, Codex, OpenCode, and other MCP-capable agents tools to see and control the Mac running the Paseo daemon.

Current release: **v0.10.0**. Computerise follows [Semantic Versioning](https://semver.org/); while the API is pre-1.0, minor releases may intentionally tighten configuration contracts.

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
- Allow and Deny cards in agent chats, plus "Allow <app> this turn" for pointer actions; each waiting request also shows a desktop notification naming the chat
- A one-agent-at-a-time screen lease
- Mandatory built-in blocks for Paseo, terminals, code-running apps, System Settings, and password managers, which also cover the apps inside their bundles
- Global Stop and Resume controls
- Accessibility, Screen Recording, and engine health in the Computer panel, with buttons to open the matching System Settings pane, ask macOS for the Accessibility prompt, and check Screen Recording
- Audit logging that records typed character counts, never typed text

Plugins' helper workers, which run in Paseo's `plugin-data/<plugin>/workers` folders (summaries, memory capture), get no computer tools or note: they never use the screen. Quick Chats and other chats keep them.

## Requirements

- macOS
- Paseo 0.19.1 or later
- **Accessibility** permission for Paseo
- **Screen & System Audio Recording** permission for Paseo

After granting Screen Recording, reopen Paseo. New agents receive the computer tools when they are created.

## Use

In an agent composer:

```text
/computer ask
/computer auto
/computer bypass
/computer off
/computer status
```

The **Computer** button in the workspace header sets the mode of every chat in that workspace at once; its label shows the shared mode, or "Computer mixed" when the chats differ, and its menu marks the shared mode with a check. `/computer` and the **Computer** workspace panel set one chat at a time. New agents start in ask mode; agents that had the computer tools before v0.5.0 stay off until you choose a mode, and a child of an agent that is off starts off. Ask mode requires approval for every input action; read-only screenshots and accessibility snapshots never ask. An approval waits up to **Wait for an answer** in the plugin settings (5 seconds to 30 minutes, default 1 minute); Codex chats, and chats created before v0.7.0, stop waiting after 55 seconds because their client gives up on the call. For clicks, moves, drags, and scrolls, **Allow <app> this turn** also allows later pointer actions in that same app until the agent's turn ends; typing, key presses, opening apps, and drags between two apps always ask. Key presses with cmd, ctrl, or option ask even in auto mode, because they can be another app's global shortcut. Requests still waiting when the turn ends, the agent closes, its mode changes, or the agent's tool call times out are withdrawn. Turning an agent off, or from auto to ask, interrupts the step it is running.

## Security model

New agents start in ask mode, so they can take screenshots and accessibility snapshots without asking; use `/computer off` for an agent that should not see the screen. Screenshots and accessibility snapshots are returned to the agent and therefore sent to that agent's model provider. If the saved modes cannot be read, every agent that already has the computer tools is set to off. While the plugin settings are invalid, tools that see or touch the screen refuse. Enabling desktop control weakens a provider's command or filesystem sandbox because the agent can operate signed-in desktop applications with the macOS user's permissions.

Ask mode helps prevent mistakes and prompt-injected actions, but it is not a security boundary against an already-hostile agent with arbitrary local command access. See [OVERVIEW.md](OVERVIEW.md) for the complete safety and data notes.

Screenshots capture the full main display by default. Turn on **Show agents only the front app** in the plugin settings to send only the front app's windows, at their real positions, with the rest of the screen black. Computerise refuses capture when a password manager is frontmost, and paints the windows of password managers and apps hidden in the settings black in full-display screenshots and zooms, including desktop-level windows such as Finder's desktop icons. A click, move, drag, or scroll is checked again right before it is posted, and does nothing if another app's window has appeared under it. An app inside a blocked app's bundle, such as the Passwords menu-bar helper, is hidden and blocked the same way as that app.

## Development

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

Choose **Bypass approvals** in the Computer panel or workspace header, or use `/computer bypass`. No input action asks for approval, including Command, Control, and Option shortcuts. Automatic mode still asks for those shortcuts. Bypass is never the default and normal mode cycling never enters it.

Stop, caller identity, the exclusive screen lease, rate limits, capture masking, and direct target app blocks remain enforced. Global shortcuts can invoke other apps, including blocked apps, so direct target blocks do not contain their effects. Only use Bypass for an agent you trust. Changing Bypass to a lower mode interrupts its running input and rechecks queued shortcuts.

The panel distinguishes missing permissions from readiness, includes background agents across every list page, names the controlling agent, and labels screenshots as historical rather than live. Action results distinguish sending input from verifying the intended effect. Pointer input checks the process as well as the app immediately before posting; typing checks the foreground receiver before every character. Foreground input is still global and a nonactivating panel may receive keys without becoming the front app. This is not background window control.

### Rollback from Bypass

Before installing an older release, change every Bypass agent to Ask. Older clients and releases cannot read the new mode. Update the daemon and connected app together before selecting Bypass.

If an older client cannot open the controls, disable Computerise with the CLI, back up its private `control.json`, and replace only mode values equal to `bypass` with `ask`. Keep all other fields intact. Install the previous revision, enable the plugin, and check its running status. The control file lives in Computerise's plugin-data folder under the selected Paseo home. Do not edit files inside the managed plugin checkout.

## Background native windows

Use `list_windows` to discover native app windows, `read_window` with its `pid` and `window_id`, then `act_window` with an element number from that read. These tools do not activate apps, move the real pointer, send global keys, or change the clipboard. The original screen-coordinate tools remain foreground tools; use the new window tools when you want to keep working in another app. Existing agents need to be recreated to receive the additional tools.

Supported background actions are `press`, `set_value` (replace an editable value), `insert_text` (replace the observed selection, or insert at its cursor), and `scroll_up`, `scroll_down`, `scroll_left`, `scroll_right` when the control advertises a supported accessibility action. Scrollbars may expose increment/decrement actions; apps that do not expose scrolling refuse instead of using the real mouse. Canvas clicks, hover, drag, arbitrary key chords, minimized windows, and windows on other Spaces are not supported by this path.

The window is bound to its process launch identity, window ID, bounds, and a fresh control signature. A closed/moved window, restarted process, changed control value or selection requires another read. Observations expire after 120 seconds and clear on mode changes, Stop, turn end, or close. Ambiguous window matching refuses. Secure fields cannot be read or edited, and text editing refuses values longer than the 2000-unit observation bound. Identical replacement controls with identical public attributes cannot be distinguished.

Ask still requests approval for background input. Bypass skips approval only; direct target blocks, Stop, identity, rate limits and the one-agent lease still apply. Reads never inspect the unrelated foreground app. Each accepted action returns the selected window's state, not a foreground snapshot. An accepted accessibility action is not proof that the intended task succeeded. An app can activate itself as a consequence of an action; the tool reports a focus/pointer change instead of hiding it or automatically retrying.

Run `npm run test:background-live` on macOS with existing Accessibility permission to build a disposable native fixture and verify background read, replacement, insertion, and checkbox press while measuring foreground and pointer. The fixture requires local Xcode Command Line Tools for tests only; the shipped plugin adds no compiler or native-helper dependency.
