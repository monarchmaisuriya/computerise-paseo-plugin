# Changelog

## [0.29.0] - 2026-12-30

- A simpler Computer panel. Its state, the agent using the Mac, Stop and waiting approvals stay at the top, above four tabs: Agents, Live control, Activity and Tools.
- Limits and pause are now on each agent, under More. You choose a window from a list instead of typing an agent ID.
- Choosing Bypass in the panel changes nothing until you confirm its warning.
- Recent actions show one line per action and the newest 10 first. Only failures use the warning colour.
- The last deleted recipe can be restored with Undo until you close the panel.

## [0.28.1] - 2026-12-30

- Fixes the installation. 0.28.0 could not be installed, because one file imported a type from a package that installed plugins do not have. It includes everything listed under 0.28.0.

## [0.28.0] - 2026-12-30

- Live control: pick a window in the Computer panel, type instructions, and correct them while a Codex agent works. It acts in that window without asking. Its only other tools list or read MCP resources, and none are offered.
- Approval cards appear again while the Computer panel is open. They failed with "Could not ask the user", because the plugin used a connection Paseo had already closed.
- Requires Paseo 0.23.0.

## [0.27.0] - 2026-12-30

- Pressing Escape twice within a second stops all computer use, like Stop, while an agent holds the screen.
- Foreground input, `open_app` included, is refused while you use the mouse or keyboard, in every mode including Bypass, instead of fighting you for the pointer.
- `key` and `type_window` accept punctuation names such as `minus`, `grave`, `equal`, `comma` and `period`.

## [0.26.0] - 2026-12-27

- Menu-bar items can be clicked. macOS draws the menu bar as one window with no app identity, so every click there was refused as "Window Server (unknown app)". The click now belongs to the app whose item is at that point, and that app's blocks apply; a point with no app is still refused. This applies in every mode: Automatic clicks menu-bar items without asking.
- Bypass no longer needs the **Background clicks** and **Background gestures** switches. This also applies to agents already in Bypass, including when the switches are off. Outside Bypass the switches work as before.
- Bypass allows 300 actions and 600 calls a minute, up from 60 and 120.
- In every mode, `scroll` and `scroll_window` take up to 100 lines (was 20), `key` and `type_window` repeat a key up to 100 times (was 20), and `wait` takes up to 30 seconds (was 10) and ends when the call is cancelled.
- Unchanged in Bypass: Stop, pause, holding Escape, the refusal to send input while a macOS password or consent prompt is on screen, the pause while you use the same app, and the checks that the target has not changed.

## [0.25.3] - 2026-12-27

- Stop, a mode change, a cancelled call or the time limit no longer leaves a background drag's button held. The script host asks the running drag to stop and gives it 0.5 seconds to release the button and report how many steps ran; only a drag that does not answer in that time is ended without a button-up. Other scripts are still ended at once.

## [0.25.2] - 2026-12-27

- `drag_window` always releases the button where the drag stopped when posting a step fails partway, not only when Escape or a system prompt stops it. A kill from outside the script (Stop, cancel, timeout) still cannot send it.

## [0.25.1] - 2026-12-27

- In Bypass, the exact-window tools (`read_window`, `act_window`, `act_control`, `type_window`, `click_window`, `scroll_window`, `hover_window`, `drag_window`, `manage_window` and recipes) now act on windows of apps macOS reports with no bundle id, such as an app whose launcher runs it through `sandbox-exec`. They are bound to the process launch and window id, not the bundle id. Foreground `click`, `type` and `key` still refuse such apps, and Ask and Automatic are unchanged.
- `open_app` opens the app bundle it resolved by its path, so an app bundle Launch Services has not registered (for example one in a temporary folder) opens instead of failing.
- Agents are told that window tools never bring a window forward, so foreground keys still go to the front app; they should use `type_window` for a window they read.

## [0.25.0] - 2026-12-23

- New `scroll_window`, `hover_window` and `drag_window` tools: scroll, hover and drag with the left button at window-local points of a background window, without bringing it forward or moving the pointer. Off until **Background gestures** is turned on in settings, in every mode including Bypass. They pass the same checks as `click_window`; a drag stays inside one window and releases the button if Escape or a system prompt stops it midway.
- Tested live on TextEdit. Hover and Chromium apps are not tested live yet.

## [0.24.0] - 2026-12-19

- Cleaner computer-mode header. The button reads `Computer: Off`, `Ask`, `Auto`, `Bypass` or `Mixed`, and the menu lists the four mode names without a chat count.
- The review that opens from a mode is simpler: the mode as its heading, how many chats change, the mode's description (Bypass marked with a warning bar), one line per chat with its current and new mode, and one row of actions: Close, Refresh and Apply. Nothing was removed: chats without computer tools, chat ids, stale-review protection and error messages all remain.

## [0.23.0] - 2026-12-19

- New `click_window` tool: click, double click or right click a point of a background window, without bringing it forward or moving the pointer. Off until **Background clicks** is turned on in settings, in every mode including Bypass, because it relies on two undocumented macOS calls (`CGEventSetWindowLocation`, `SLPSPostEventRecordTo`). The window must be read with `read_window` or `find_control` first. Refused when the point is outside the window or on another window or a password field, when the window changed, while you are active in that app, during system prompts and while Escape is held.
- Tested live on TextEdit. Chromium apps are not tested yet. The setting stays until the live test passes on two more macOS minor releases.

## [0.22.0] - 2026-12-18

Also ships the 0.21.0 changes below, which were not released on their own.

- `preview_window` returns point-sized images and accepts `ocr: true`.
- `read_window` reports how many controls and text lines it found, and suggests `wake_web_content` or a preview with OCR when a window exposes fewer than 3 controls.
- `act_window` names text that appeared in the window after the action, and no longer calls a control gone when the read after the action was partial.
- `type_window` checks for system prompts every tenth key instead of every key, so long text no longer risks the script timeout; the panel shows it under its own name.
- Typing into a password field is refused if the agent left Bypass while the action waited for approval.

## [0.21.0] - 2026-12-18

- New `type_window` tool: type text or press a key combination into the focused control of a background window, without bringing it forward, moving the pointer or using global keys. It is refused for password fields, during system prompts, while Escape is held, and as soon as focus moves off the observed control.
- Holding the physical Escape key stops agent typing, key presses, pointer gestures and background actions before their next event.
- Outside Bypass, foreground typing and key presses are refused while a password field has keyboard focus.
- More terminals and password managers are blocked by default, and the macOS login window and authorization host join the system prompts that stop all input. Built-in blocks now match bundle ids without regard to case.
- `act_window` adds `scroll_to_visible`, `cancel`, `pick` and `focus`, and names what changed on the control it acted on.
- `wake_web_content` also works for Chromium-based apps that take only `AXEnhancedUserInterface`.

## [0.20.0] - 2026-12-17

- Computerise sends no input while a macOS password, authentication or consent prompt is on screen, in every mode including Bypass. Keys, clicks, scrolls, drags, background actions and window changes are refused with "A macOS system prompt (...) is on screen; no input was sent", and the agent is told to ask you to answer it. Outside Bypass these prompt windows are also hidden from view.
- Every input tool result ends with an outcome line and MCP structured content: whether input was not sent, sent or unknown, and whether an expected condition was verified.
- New `act_control` tool: find a control by selector, optionally scroll to reveal it, act once and verify, in one call. Each input still asks separately in Ask mode. Existing agents need to be recreated to receive it.
- `wait_window`, `verify_window` and `act_control` accept `stable_samples`, so a value that only passes through the expected state is not reported as verified.
- `read_window`, `find_control` and `act_control` accept `wake_web_content: true`, which turns on a Chromium or Electron app's web accessibility tree.

## [0.19.0] - 2026-12-12

- Reopened chats no longer get Computerise's foreground-approval guidance when their provider cannot use it: the provider takes no MCP servers, ignores added instructions, or its Paseo tool policy blocks `open_app`.
- The Computerise settings screen shows "Blocked by tool policy for <provider>: <tools>" when a provider's Paseo tool policy blocks computer tools.
- Approval cards, the Computer panel, window workflows and the workspace permission review follow your Paseo font size.
- The README explains how to mark Computerise as a required plugin on a shared daemon.

## [0.18.0] - 2026-12-12

- Keeps preapproved provider tools that have no MCP server (Paseo 0.21 tool policies) when giving an agent the computer tools.
- Requires Paseo 0.21.1 or later on the daemon and app, and builds against `@getpaseo/plugin` 0.21.1. Paseo 0.20 daemons and apps no longer load this version; update Paseo first.

## [0.17.1] - 2026-12-10

- Match computer approval cards to Paseo's neutral outlined permission actions, normal interface typography, Check/X icons, hover feedback and compact stacked touch controls.
- Keep decisions request-owned across rapid presses, in-flight updates, errors and replacement cards. A successful response remains disabled until the server resolves the request.
- Clarify that an Ask-mode foreground tool call requests the existing Allow/Deny card; it does not need a second plain-chat permission question. Refresh this guidance for equipped existing sessions without changing seats, saved modes or tool policy. Automatic/Bypass foreground permission boundaries remain unchanged.
- Patch release is based on v0.17.0 and excludes unreleased display/window/layout development.

## [0.17.0] - 2026-12-10

- Add optional `ocr: true` on screenshots and zooms. Apple Vision recognizes text from the exact already-authorized image and returns bounded text, confidence and image-local top-left rectangles. No extra capture, actionable element IDs or automatic input is introduced; calls without OCR retain their existing behavior.
- Keep recognition errors content-free, initialize OCR frameworks only when requested, bound decoded image and result sizes, and remove the private temporary image after processing. Existing masking and withdrawal checks surround recognition.
- Add repeated native product-host recognition tests for text, blank, duplicate and JPEG fixtures, plus endpoint tests for capture reuse, privacy and revocation.
- This release does not add universal desktop coverage, multiple-display support or richer background gestures. Historical pointer movement during background live testing remains unattributed; an unchanged native regression passed during current release verification, which is not a root-cause resolution.

## [0.16.0] - 2026-12-10

- Expand physical keyboard support to shifted US ANSI symbols (including literal plus and Command-plus), F13-F20, Help and keypad keys. Automatic-mode shortcut approval rules remain unchanged.

- Preserve the observed process for foreground typing and key presses, checking it before every character or repeated press. Another process with the same app bundle no longer silently receives the remaining input.
- Apply the background observation lifetime and exclusive screen lease to text-range reads. Expired observations and changed lease turns return no field contents.
- Correct agent guidance: Bypass ignores saved app/window restrictions and app blocks, but retains human withdrawal, target checks, limits and macOS permissions. Unsupported background operations remain unsupported; uncertain input is never automatically repeated.

## [0.15.0] - 2026-12-10
- `list_windows` names running apps with no window on this desktop (another desktop, minimised or hidden), and says `open_app` brings them forward; it also says how many apps the block list hides. Before, an app on another desktop was silently missing, and agents read that as blocked and never asked for approval.

- Build against the Paseo 0.20.3 plugin SDK and register lifecycle hooks with `addHook`, replacing the deprecated `server.on` and `server.before`. Still requires Paseo 0.20.2 or later.
- Auto-approve the agent CLI's own permission prompt only for this plugin's own tools. Paseo 0.20.3 names the MCP tool in each request, so a Codex prompt for any other tool on a server with the same name is left to the user. Older Paseo keeps the previous matching.
- Approval notifications come from the server: one Paseo notification per request on desktop, web, or phone, and tapping it opens the chat. The client no longer uses the browser notification API.
- Refuse a mode change for a chat that has no computer tools, instead of saving it.
- Withdraw waiting approvals when the plugin unloads, without saving a Stop.
- Remove each 250 ms wait's abort listener when the wait ends, and forget an archived agent's operation state.

## 0.14.1 - 2026-12-09

- Bound the workspace permission review to a readable desktop width and height, including when opened from a submenu. Compact layouts fit their available width.
- Keep confirmation and secondary actions visible while the coverage list scrolls. Distinguish the confirmation action and Bypass warning without changing permission behavior or hiding exact chat IDs.

## 0.14.0 - 2026-12-09

- Review exact workspace chat coverage, current and proposed modes, and exclusions before applying a bulk permission change. Preview makes no mode change.
- Recheck reviewed identities and modes at the server-owned conditional apply boundary. Stale reviews reject rather than retarget; save failures and intervening safer changes report explicit outcomes.
- Preserve immediate Off and Global Stop behavior and the original per-chat controls.

## 0.13.2 - 2026-12-09

- Require Paseo 0.20.2 or later on the daemon and app, and pin the development SDK to 0.20.2. No permission or desktop-control behavior changes.

## 0.13.1 - 2026-12-09

- Complete all agent pages before showing workspace-wide computer-use mode controls, including after reconnect.
- Reconcile live chat changes while pages load and discard stale page results. Incomplete or failed membership loading cannot apply a partial workspace-wide mode change.
- Release late subscription setup and pending page reads during plugin cleanup.
