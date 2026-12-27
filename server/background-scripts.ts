// Errors that start with this marker were thrown before any input was posted. The engine turns them
// into a typed error, so the tool result can say no input was sent without parsing the wording.
export const NO_INPUT_MARKER = "[no-input] ";

// A window of a process that owns password, authentication or consent prompts, on screen at any layer.
// owners comes from the caller on every request; an empty or missing list refuses rather than passes.
// Needs AppKit and CoreGraphics.
export const PROMPT_GUARD = String.raw`
function promptOnScreen(owners) {
  if (!owners || !owners.length) throw new Error('${NO_INPUT_MARKER}The system prompt list is missing; no input was sent');
  var onScreenOnly = 1, raw = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(onScreenOnly, 0))), seen = {};
  for (var i = 0; i < raw.length; i++) {
    var pid = raw[i].kCGWindowOwnerPID;
    if (!Object.prototype.hasOwnProperty.call(seen, pid)) {
      var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
      seen[pid] = app.isNil() ? null : (ObjC.unwrap(app.bundleIdentifier) || null);
    }
    if (seen[pid] !== null && owners.indexOf(seen[pid]) !== -1) return seen[pid];
  }
  return null;
}
// The physical Escape key, read from the hardware key state (keycode 53). Holding it stops agent input
// between events; it never stops the user's own keys.
function escapeHeld() {
  return Boolean($.CGEventSourceKeyState(1, 53));
}
function escapeRefusal(progress) {
  return new Error((progress ? '' : '${NO_INPUT_MARKER}') + 'You pressed Escape; ' + (progress || 'no input was sent') + '. Ask before continuing');
}
// Whether the control with keyboard focus in this process is a password field.
function secureFieldFocused(pid) {
  ObjC.import('ApplicationServices');
  var app = $.AXUIElementCreateApplication(pid), ref = Ref();
  $.AXUIElementSetMessagingTimeout(app, 0.8);
  if ($.AXUIElementCopyAttributeValue(app, $('AXFocusedUIElement'), ref) !== 0) return false;
  var focused = ObjC.castRefToObject(ref[0]);
  function text(name) { var r = Ref(); if ($.AXUIElementCopyAttributeValue(focused, $(name), r) !== 0) return null; return ObjC.unwrap(ObjC.castRefToObject(r[0])); }
  return text('AXRole') === 'AXSecureTextField' || text('AXSubrole') === 'AXSecureTextField';
}
function promptRefusal(owner, progress) {
  return new Error((progress ? '' : '${NO_INPUT_MARKER}') + 'A macOS system prompt (' + owner + ') is on screen; ' + (progress || 'no input was sent') + '. Ask the user to answer it; never type into it');
}`;

// Fixed source shared by the real macOS adapter and the behavioral boundary tests.
export const BACKGROUND_PROGRAM = String.raw`
function requireNoPrompt(native, input) {
  if (native.escapeHeld && native.escapeHeld()) throw new Error('${NO_INPUT_MARKER}You pressed Escape; no input was sent. Ask before continuing');
  var owner = native.promptOnScreen(input.promptOwners);
  if (owner) throw new Error('${NO_INPUT_MARKER}A macOS system prompt (' + owner + ') is on screen; no input was sent. Ask the user to answer it; never type into it');
}
// Keys for a background window go to its process with CGEventPostToPid, never to the front app. Before
// every key the app's focused window and focused control must still be the observed ones, the control
// must not be a password field, and no prompt or Escape may be present.
function postKeysToWindow(native, input, root, target, before) {
  var total = input.events.length;
  for (var i = 0; i < total; i++) {
    var progress = i === 0 ? null : 'typing stopped after ' + i + ' of ' + total + ' keys';
    function refuse(text) { return new Error((progress ? '' : '${NO_INPUT_MARKER}') + text + '; ' + (progress || 'no input was sent')); }
    if (native.escapeHeld && native.escapeHeld()) throw refuse('You pressed Escape');
    // Listing every on-screen window is the slowest check, so it runs before the first key and every
    // tenth after it, as for foreground typing; focus is still checked before every key.
    var owner = i % 10 === 0 ? native.promptOnScreen(input.promptOwners) : null;
    if (owner) throw refuse('A macOS system prompt (' + owner + ') is on screen. Ask the user to answer it');
    var focus = native.focus(input.pid);
    if (!focus.window || !native.same(focus.window, root)) throw refuse('The window no longer has keyboard focus in its app; read_window again');
    if (!focus.element || !native.same(focus.element, target)) throw refuse('Keyboard focus moved off the observed control; read_window again');
    if (focus.secure) throw refuse('A password field has keyboard focus');
    native.postKey(input.pid, input.events[i]);
  }
  var after = native.status();
  return { accepted: true, foregroundChanged: before.pid !== after.pid, pointerChanged: before.x !== after.x || before.y !== after.y };
}
// A click for a background window goes to its process with CGEventPostToPid, carrying the window number
// and the window-relative point (set by the undocumented CGEventSetWindowLocation); without those fields
// macOS drops it. The point must hit a control inside the observed window that is not a password field.
function postClickToWindow(native, input, root, window, before) {
  var point = input.point, total = input.count || 1;
  if (point.x < 0 || point.y < 0 || point.x >= window.width || point.y >= window.height) throw new Error('${NO_INPUT_MARKER}The point is outside the window; no input was sent');
  if (!native.clickCallsSupported()) throw new Error('${NO_INPUT_MARKER}Background clicks are not supported on this macOS version; no input was sent');
  var screen = { x: window.x + point.x, y: window.y + point.y };
  var hit = native.elementAt(input.pid, screen.x, screen.y);
  if (!hit || !hit.window || !native.same(hit.window, root)) throw new Error('${NO_INPUT_MARKER}The point is not inside the observed window; no input was sent');
  if (hit.secure) throw new Error('${NO_INPUT_MARKER}The point is on a password field; no input was sent');
  // Without these records the app drops clicks for any window that is not already its key window.
  if (!native.makeKeyWindow(input.pid, input.windowId)) throw new Error('${NO_INPUT_MARKER}The app did not take the window as its key window; no input was sent');
  for (var i = 0; i < total; i++) {
    var progress = i === 0 ? null : 'clicking stopped after ' + i + ' of ' + total + ' clicks';
    function refuse(text) { return new Error((progress ? '' : '${NO_INPUT_MARKER}') + text + '; ' + (progress || 'no input was sent')); }
    if (native.escapeHeld && native.escapeHeld()) throw refuse('You pressed Escape');
    var owner = native.promptOnScreen(input.promptOwners);
    if (owner) throw refuse('A macOS system prompt (' + owner + ') is on screen. Ask the user to answer it');
    native.postClick(input.pid, input.windowId, screen, point, input.button, i + 1);
  }
  var after = native.status();
  return { accepted: true, foregroundChanged: before.pid !== after.pid, pointerChanged: before.x !== after.x || before.y !== after.y };
}
// A wheel, hover or drag gesture at window-local points of the observed window, posted to its process
// only. Every point must land on that window and not on a password field. A drag that stops after its
// button-down always posts the button-up, including when the plugin asks it to stop (Stop, cancel,
// deadline): it watches for that request between steps.
var DRAG_STEPS = 10;
function postGestureToWindow(native, input, root, window, before) {
  var g = input.gesture, points = g.type === 'drag' ? [g.from, g.to] : [g.point];
  points.forEach(function (point) {
    if (point.x < 0 || point.y < 0 || point.x >= window.width || point.y >= window.height) throw new Error('${NO_INPUT_MARKER}The point is outside the window; no input was sent');
  });
  if (!native.clickCallsSupported()) throw new Error('${NO_INPUT_MARKER}Background gestures are not supported on this macOS version; no input was sent');
  function screenOf(point) { return { x: window.x + point.x, y: window.y + point.y }; }
  points.forEach(function (point) {
    var screen = screenOf(point), hit = native.elementAt(input.pid, screen.x, screen.y);
    if (!hit || !hit.window || !native.same(hit.window, root)) throw new Error('${NO_INPUT_MARKER}The point is not inside the observed window; no input was sent');
    if (hit.secure) throw new Error('${NO_INPUT_MARKER}The point is on a password field; no input was sent');
  });
  // Listing every on-screen window is the slowest check, so prompts are checked before the first event
  // and every fifth after it; Escape is checked before every event.
  var events = 0;
  function stopReason() {
    if (native.stopRequested && native.stopRequested()) return 'Computer use was stopped';
    if (native.escapeHeld && native.escapeHeld()) return 'You pressed Escape';
    var owner = events++ % 5 === 0 ? native.promptOnScreen(input.promptOwners) : null;
    return owner ? 'A macOS system prompt (' + owner + ') is on screen. Ask the user to answer it' : null;
  }
  function refuse(text, progress) { return new Error((progress ? '' : '${NO_INPUT_MARKER}') + text + '; ' + (progress || 'no input was sent')); }
  if (g.type === 'scroll') {
    for (var t = 0; t < g.ticks; t++) {
      var scrollStop = stopReason();
      if (scrollStop) throw refuse(scrollStop, t === 0 ? null : 'scrolling stopped after ' + t + ' of ' + g.ticks + ' steps');
      native.postScroll(input.pid, input.windowId, screenOf(g.point), g.point, g.dy, g.dx);
    }
  } else if (g.type === 'hover') {
    var hoverStop = stopReason();
    if (hoverStop) throw refuse(hoverStop, null);
    native.postMouse(input.pid, input.windowId, 5, screenOf(g.point), g.point, 0);
  } else {
    var downStop = stopReason();
    if (downStop) throw refuse(downStop, null);
    // Button events are dropped for a window that is not its app's key window, as for clicks.
    if (!native.makeKeyWindow(input.pid, input.windowId)) throw new Error('${NO_INPUT_MARKER}The app did not take the window as its key window; no input was sent');
    native.postMouse(input.pid, input.windowId, 1, screenOf(g.from), g.from, 1);
    // Once the button is down, every way out of the loop releases it where the drag stopped.
    var last = g.from;
    try {
      for (var s = 1; s <= DRAG_STEPS; s++) {
        var dragStop = stopReason();
        if (dragStop) throw refuse(dragStop, 'dragging stopped after ' + (s - 1) + ' of ' + DRAG_STEPS + ' steps and the button was released');
        var next = { x: g.from.x + (g.to.x - g.from.x) * s / DRAG_STEPS, y: g.from.y + (g.to.y - g.from.y) * s / DRAG_STEPS };
        native.postMouse(input.pid, input.windowId, 6, screenOf(next), next, 1);
        last = next;
      }
    } finally {
      native.postMouse(input.pid, input.windowId, 2, screenOf(last), last, 1);
    }
  }
  var after = native.status();
  return { accepted: true, foregroundChanged: before.pid !== after.pid, pointerChanged: before.x !== after.x || before.y !== after.y };
}
function runBackground(native, input) {
  var windows = native.windows(Boolean(input.includeOffscreen || input.kind === 'manage'));
  if (input.kind === 'list') return { windows: windows };
  var window = windows.filter(function (w) { return w.pid === input.pid && w.id === input.windowId; })[0];
  if (!window) throw new Error('The selected window is gone; list_windows and read_window again');
  if (input.identity && (window.instance !== input.identity.instance || window.bundleId !== input.identity.bundleId || JSON.stringify(window.within) !== JSON.stringify(input.identity.within))) throw new Error('The selected process changed; read_window again');
  var woke = input.kind === 'read' && input.wake && native.wakeWebContent ? native.wakeWebContent(input.pid) : false;
  var wokeWith = typeof woke === 'string' ? woke : null;
  woke = Boolean(woke);
  var retained = input.kind === 'manage' && native.retainedRoot ? native.retainedRoot(window) : null;
  var roots = retained ? [retained] : native.roots(input.pid).filter(function (root) {
    var frame = native.describe(root).frame;
    return frame && Math.abs(frame[0] - window.x) < 1 && Math.abs(frame[1] - window.y) < 1 && Math.abs(frame[2] - window.width) < 1 && Math.abs(frame[3] - window.height) < 1;
  });
  if (roots.length !== 1) throw new Error('The accessibility window cannot be matched uniquely; nothing was done');
  if (native.rememberRoot) native.rememberRoot(window, roots[0]);
  if (input.kind === 'manage') {
    if (JSON.stringify(window) !== JSON.stringify(input.window)) throw new Error('The selected window changed before lifecycle action; list_windows again');
    var liveWindow = native.windows(true).filter(function(w) { return w.pid === window.pid && w.id === window.id; })[0];
    if (!liveWindow || JSON.stringify(liveWindow) !== JSON.stringify(window)) throw new Error('The selected window changed before lifecycle action; nothing was done');
    if (native.userActive && native.userActive(input.pid)) throw new Error('The user is active in this app; no lifecycle input was sent');
    requireNoPrompt(native, input);
    return native.manage(roots[0], window.pid, input.operation);
  }
  if (input.kind === 'click' || input.kind === 'gesture') {
    if (JSON.stringify(window) !== JSON.stringify(input.window)) throw new Error('The selected window changed; read_window again');
    var liveWindowForClick = native.windows().filter(function (w) { return w.pid === window.pid && w.id === window.id; })[0];
    if (!liveWindowForClick || JSON.stringify(liveWindowForClick) !== JSON.stringify(window)) throw new Error('The selected window changed before input; nothing was done');
    var beforeClick = native.status();
    if (native.userActive && native.userActive(input.pid)) throw new Error('The user is active in this app; read_window again after they finish');
    requireNoPrompt(native, input);
    return input.kind === 'click' ? postClickToWindow(native, input, roots[0], window, beforeClick) : postGestureToWindow(native, input, roots[0], window, beforeClick);
  }
  var includeMenus = Boolean(input.includeMenus || (input.state && input.state.includeMenus));
  var offset = input.offset || 0, limit = input.limit || 200;
  var queue = [roots[0]], refs = [], elements = [], deadline = Date.now() + 5000, visited = 0, limited = false;
  if (includeMenus) queue = queue.concat(native.menus(input.pid));
  while (queue.length && visited < 2000 && elements.length < limit) {
    if (Date.now() >= deadline) throw new Error('The selected window took too long to read; nothing was done');
    var ref = queue.shift(), element = native.describe(ref);
    if (visited >= offset) { refs.push(ref); elements.push(element); }
    visited++;
    if (!element.secure) {
      var remaining = Math.max(0, 2000 - visited - queue.length), children = native.children(ref, remaining);
      if (children.length >= remaining) limited = true;
      queue = queue.concat(children);
    }
  }
  if (input.kind === 'read') return { window: window, elements: elements, cut: queue.length > 0 || limited, offset: offset, includeMenus: includeMenus, woke: woke, wokeWith: wokeWith };
  var expected = input.expected, index = input.element - 1, current = elements[index];
  if (!current || JSON.stringify(current) !== JSON.stringify(expected)) throw new Error('The selected control changed; read_window again');
  if (current.secure) throw new Error('Secure controls cannot be read or edited');
  if (input.kind === 'text') return native.textRange(refs[index], input.range, current.fingerprint);
  if (current.enabled === false) throw new Error('The selected control is disabled');
  if (JSON.stringify(window) !== JSON.stringify(input.window)) throw new Error('The selected window changed; read_window again');
  var live = native.windows().filter(function (w) { return w.pid === window.pid && w.id === window.id; })[0];
  if (!live || JSON.stringify(live) !== JSON.stringify(window)) throw new Error('The selected window changed before input; nothing was done');
  var before = native.status(), target = refs[index], result;
  if (JSON.stringify(native.describe(target)) !== JSON.stringify(expected)) throw new Error('The selected control changed immediately before input; nothing was done');
  if (native.userActive && native.userActive(input.pid)) throw new Error('The user is active in this app; read_window again after they finish');
  requireNoPrompt(native, input);
  if (input.kind === 'keys') return postKeysToWindow(native, input, roots[0], target, before);
  var actions = { press: 'AXPress', scroll_up: 'AXScrollUp', scroll_down: 'AXScrollDown', scroll_left: 'AXScrollLeft', scroll_right: 'AXScrollRight', show_menu: 'AXShowMenu', confirm: 'AXConfirm', increment: 'AXIncrement', decrement: 'AXDecrement', scroll_to_visible: 'AXScrollToVisible', cancel: 'AXCancel', pick: 'AXPick' };
  if (input.action === 'focus') {
    if (!current.focusable) throw new Error('This control cannot take keyboard focus; no foreground fallback was used');
    result = native.set(target, 'AXFocused', true);
  } else if (input.action === 'expand' || input.action === 'collapse' || input.action === 'select') {
    result = native.set(target, input.action === 'select' ? 'AXSelected' : 'AXExpanded', input.action !== 'collapse');
  } else if (input.action === 'select_text' || input.action === 'replace_range') {
    if (!input.range || input.range[0] < 0 || input.range[1] < 0) throw new Error('A nonnegative text range is required');
    if (input.action === 'replace_range' && typeof input.text !== 'string') throw new Error('Range replacement requires explicit text');
    if (current.truncated && !current.fingerprint) throw new Error('The full value cannot be compared safely');
    result = native.range(target, input.range, input.action === 'replace_range' ? input.text : null);
  } else
  if (input.action === 'set_value' || input.action === 'insert_text') {
    if (current.truncated && !current.fingerprint) throw new Error('The control value is too long to compare safely; no text was changed');
    if (input.action === 'insert_text' && !current.selection) throw new Error('The text selection is unavailable; no text was changed');
    if (!current.writable) throw new Error('This control does not support background text editing; no foreground fallback was used');
    var attribute = input.action === 'set_value' ? 'AXValue' : 'AXSelectedText';
    result = native.set(target, attribute, input.text);
  } else {
    var action = actions[input.action];
    if (current.role === 'AXScrollBar') {
      if (input.action === 'scroll_down' || input.action === 'scroll_right') action = 'AXIncrement';
      if (input.action === 'scroll_up' || input.action === 'scroll_left') action = 'AXDecrement';
    }
    if (!action || current.actions.indexOf(action) === -1) throw new Error('This control does not support that background action; no foreground fallback was used');
    result = native.perform(target, action);
  }
  if (result !== 0) throw new Error('The app refused the background action (accessibility error ' + result + '); its effect is unknown, read_window before retrying');
  var after = native.status();
  return { accepted: true, foregroundChanged: before.pid !== after.pid, pointerChanged: before.x !== after.x || before.y !== after.y };
}`;

export const BACKGROUND_NATIVE = String.raw`
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
ObjC.import('ApplicationServices');
ObjC.bindFunction('CC_SHA256', ['void *', ['void *', 'unsigned int', 'void *']]);
function valueFingerprint(value) {
  if (typeof value !== 'string') return null;
  if (value.length > 1000000) return null;
  var data = $(value).dataUsingEncoding($.NSUTF8StringEncoding), digest = $.NSMutableData.dataWithLength(32);
  $.CC_SHA256(data.bytes, data.length, digest.mutableBytes);
  return ObjC.unwrap(digest.base64EncodedStringWithOptions(0));
}
function axAttribute(element, name) {
  var ref = Ref();
  if ($.AXUIElementCopyAttributeValue(element, $(name), ref) !== 0) return null;
  return ObjC.castRefToObject(ref[0]);
}
function axText(element, name) {
  var value = axAttribute(element, name);
  if (value === null) return null;
  var text = ObjC.unwrap(value);
  return typeof text === 'string' ? text.slice(0, 2000) : typeof text === 'number' || typeof text === 'boolean' ? String(text) : null;
}
function axChildren(element, name, maximum) {
  var children = axAttribute(element, name), result = [];
  if (children !== null) for (var i = 0; i < Math.min(children.count, maximum === undefined ? 2000 : maximum); i++) result.push(children.objectAtIndex(i));
  return result;
}
function axFrame(element) {
  var position = axAttribute(element, 'AXPosition'), size = axAttribute(element, 'AXSize');
  if (position === null || size === null) return null;
  var p = /x:(-?[\d.]+) y:(-?[\d.]+)/.exec(ObjC.unwrap(position.description));
  var s = /w:([\d.]+) h:([\d.]+)/.exec(ObjC.unwrap(size.description));
  return p && s ? [Number(p[1]), Number(p[2]), Number(s[1]), Number(s[2])] : null;
}
function writable(element, attribute) {
  var flag = Ref('bool');
  return $.AXUIElementIsAttributeSettable(element, $(attribute), flag) === 0 && Boolean(flag[0]);
}
// Exact AX references survive minimization, unlike window-server bounds. Never infer a new match.
var retainedWindowRoots = {}, retainedWindowOrder = [];
function windowRootKey(window) { return window.pid + ':' + window.instance + ':' + window.id; }
var wokenProcesses = {}, backgroundSource = null, clickCallsBound = null;
var backgroundNative = {
  retainedRoot: function (window) {
    var key = windowRootKey(window), ref = retainedWindowRoots[key];
    if (!ref) return null;
    var live = backgroundNative.roots(window.pid);
    if (axText(ref, 'AXRole') !== 'AXWindow' || !live.some(function(candidate) { return Boolean($.CFEqual(candidate, ref)); })) { delete retainedWindowRoots[key]; return null; }
    return ref;
  },
  rememberRoot: function (window, ref) {
    var key = windowRootKey(window);
    if (!retainedWindowRoots[key]) retainedWindowOrder.push(key);
    retainedWindowRoots[key] = ref;
    while (retainedWindowOrder.length > 256) delete retainedWindowRoots[retainedWindowOrder.shift()];
  },
  windows: function (includeOffscreen) {
    var raw = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(includeOffscreen ? 0 : 1, 0))), out = [];
    for (var i = 0; i < raw.length; i++) {
      var w = raw[i], b = w.kCGWindowBounds;
      if (w.kCGWindowLayer !== 0 || b.Width < 1 || b.Height < 1) continue;
      var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(w.kCGWindowOwnerPID);
      if (app.isNil()) continue;
      if (app.launchDate.isNil()) continue;
      out.push({ id: w.kCGWindowNumber, pid: w.kCGWindowOwnerPID, instance: String(app.launchDate.timeIntervalSince1970), name: ObjC.unwrap(app.localizedName) || '', bundleId: ObjC.unwrap(app.bundleIdentifier) || null, within: runningAppWithin(app), title: w.kCGWindowName || '', x: b.X, y: b.Y, width: b.Width, height: b.Height, onScreen: Boolean(w.kCGWindowIsOnscreen) });
    }
    return out;
  },
  roots: function (pid) {
    if (!$.AXIsProcessTrusted()) throw new Error('Accessibility permission is required for background window control');
    var app = $.AXUIElementCreateApplication(pid);
    $.AXUIElementSetMessagingTimeout(app, 1.0);
    return axChildren(app, 'AXWindows');
  },
  promptOnScreen: function (owners) { return promptOnScreen(owners); },
  escapeHeld: function () { return escapeHeld(); },
  // Set by the long-lived script host when the plugin asks the running request to stop; absent when
  // each script runs in its own osascript.
  stopRequested: function () { return typeof stopRequested === 'function' && stopRequested(); },
  // The app's focused window and focused control, compared by identity with CFEqual.
  focus: function (pid) {
    var app = $.AXUIElementCreateApplication(pid);
    $.AXUIElementSetMessagingTimeout(app, 1.0);
    var element = axAttribute(app, 'AXFocusedUIElement');
    return { window: axAttribute(app, 'AXFocusedWindow'), element: element, secure: element !== null && (axText(element, 'AXRole') === 'AXSecureTextField' || axText(element, 'AXSubrole') === 'AXSecureTextField') };
  },
  same: function (a, b) { return Boolean($.CFEqual(a, b)); },
  // One key down and up from a private event source, so the hardware idle clocks stay the user's.
  postKey: function (pid, event) {
    if (!backgroundSource) backgroundSource = $.CGEventSourceCreate(-1);
    var down = $.CGEventCreateKeyboardEvent(backgroundSource, event.code, true), up = $.CGEventCreateKeyboardEvent(backgroundSource, event.code, false);
    if (event.unit !== undefined) {
      var buf = Ref('unsigned short');
      buf[0] = event.unit;
      $.CGEventKeyboardSetUnicodeString(down, 1, buf);
      $.CGEventKeyboardSetUnicodeString(up, 1, buf);
    }
    $.CGEventSetFlags(down, event.flags || 0);
    $.CGEventSetFlags(up, event.flags || 0);
    $.CGEventPostToPid(pid, down);
    $.CGEventPostToPid(pid, up);
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.01));
  },
  // CGEventSetWindowLocation and SLPSPostEventRecordTo are undocumented; they are bound on first use so a
  // macOS without them refuses clicks instead of breaking every background script. The window point must
  // be two doubles: JXA silently drops a struct argument.
  clickCallsSupported: function () {
    if (clickCallsBound === null) {
      try {
        $.NSBundle.bundleWithPath('/System/Library/PrivateFrameworks/SkyLight.framework').load;
        ObjC.bindFunction('CGEventSetWindowLocation', ['void', ['void *', 'double', 'double']]);
        ObjC.bindFunction('SLPSPostEventRecordTo', ['int', ['void *', 'void *']]);
        ObjC.bindFunction('GetProcessForPID', ['int', ['int', 'void *']]);
        clickCallsBound = true;
      } catch (error) { clickCallsBound = false; }
    }
    return clickCallsBound;
  },
  // Three event records sent to the target process only: a process activation notice (0x0d) and the two
  // key-window records (0x01, 0x02) for the window. They make the window its app's key window without
  // activating the app or raising the window over the user's. Layout from the open-source AX Computer Use
  // helper (ax-helper.swift); true when any record was accepted.
  makeKeyWindow: function (pid, windowId) {
    var psn = $.NSMutableData.dataWithLength(8);
    if ($.GetProcessForPID(pid, psn.mutableBytes) !== 0) return false;
    var accepted = false;
    [0x0d, 0x01, 0x02].forEach(function (kind) {
      var record = $.NSMutableData.dataWithLength(0xf8), one = Ref('unsigned char');
      function put(offset, value) { one[0] = value; record.replaceBytesInRangeWithBytes({ location: offset, length: 1 }, one); }
      put(0x04, 0xf8);
      put(0x08, kind);
      if (kind === 0x0d) put(0x8a, 0x01);
      else { for (var o = 0x20; o < 0x30; o++) put(o, 0xff); put(0x3a, 0x10); }
      for (var b = 0; b < 4; b++) put(0x3c + b, (windowId >> (8 * b)) & 0xff);
      if ($.SLPSPostEventRecordTo(psn.mutableBytes, record.mutableBytes) === 0) accepted = true;
    });
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.02));
    return accepted;
  },
  // The control the app reports at a screen point, even when another app's window covers it there.
  elementAt: function (pid, x, y) {
    var app = $.AXUIElementCreateApplication(pid), ref = Ref();
    $.AXUIElementSetMessagingTimeout(app, 1.0);
    if ($.AXUIElementCopyElementAtPosition(app, x, y, ref) !== 0) return null;
    var element = ObjC.castRefToObject(ref[0]);
    return { window: axAttribute(element, 'AXWindow'), secure: axText(element, 'AXRole') === 'AXSecureTextField' || axText(element, 'AXSubrole') === 'AXSecureTextField' };
  },
  // One button down and up for the window; field 1 is the click count.
  postClick: function (pid, windowId, screen, local, button, clickState) {
    var right = button === 'right', types = right ? [3, 4] : [1, 2];
    types.forEach(function (type, index) {
      backgroundNative.postMouse(pid, windowId, type, screen, local, clickState, index === 0 ? 0.035 : 0.01);
    });
  },
  // One mouse event of the given CoreGraphics type for the window (5 moved, 1/2 left down/up, 3/4 right
  // down/up, 6 left dragged), posted to its process only.
  postMouse: function (pid, windowId, type, screen, local, clickState, pause) {
    if (!backgroundSource) backgroundSource = $.CGEventSourceCreate(-1);
    var event = $.CGEventCreateMouseEvent(backgroundSource, type, { x: screen.x, y: screen.y }, type === 3 || type === 4 ? 1 : 0);
    $.CGEventSetIntegerValueField(event, 1, clickState);
    backgroundNative.addWindowFields(event, windowId, local);
    $.CGEventPostToPid(pid, event);
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(pause === undefined ? 0.015 : pause));
  },
  // One line-unit wheel step for the window, posted to its process only.
  postScroll: function (pid, windowId, screen, local, dy, dx) {
    if (!backgroundSource) backgroundSource = $.CGEventSourceCreate(-1);
    var event = $.CGEventCreateScrollWheelEvent2(backgroundSource, 1, 2, dy, dx, 0);
    $.CGEventSetLocation(event, { x: screen.x, y: screen.y });
    backgroundNative.addWindowFields(event, windowId, local);
    $.CGEventPostToPid(pid, event);
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.02));
  },
  // Field 51 is the undocumented window number, 91 and 92 the window under the pointer and the window
  // that handles the event.
  addWindowFields: function (event, windowId, local) {
    $.CGEventSetIntegerValueField(event, 51, windowId);
    $.CGEventSetWindowLocation(event, local.x, local.y);
    $.CGEventSetIntegerValueField(event, 91, windowId);
    $.CGEventSetIntegerValueField(event, 92, windowId);
  },
  // Chromium and Electron apps build their web accessibility tree only for assistive technology, which
  // sets this attribute (electronjs.org/docs/latest/tutorial/accessibility). Set only when asked, and
  // only when the app says it is settable and not yet on; the app keeps it until it quits.
  wakeWebContent: function (pid) {
    // Some apps never report the attribute back as on, so each process is set at most once per host.
    var launch = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid), key = pid + ':' + (launch.isNil() || launch.launchDate.isNil() ? '' : String(launch.launchDate.timeIntervalSince1970));
    if (wokenProcesses[key]) return false;
    var app = $.AXUIElementCreateApplication(pid);
    $.AXUIElementSetMessagingTimeout(app, 1.0);
    // Electron documents AXManualAccessibility; Chrome itself takes only AXEnhancedUserInterface,
    // which VoiceOver sets. The first one the app accepts is set, once.
    var names = ['AXManualAccessibility', 'AXEnhancedUserInterface'], chosen = null;
    for (var n = 0; n < names.length && chosen === null; n++) {
      var flag = Ref('bool');
      if ($.AXUIElementIsAttributeSettable(app, $(names[n]), flag) !== 0 || !flag[0]) continue;
      var current = axAttribute(app, names[n]);
      if (current !== null && Boolean(ObjC.unwrap(current))) return false;
      if ($.AXUIElementSetAttributeValue(app, $(names[n]), $(true)) === 0) chosen = names[n];
    }
    if (chosen === null) return false;
    wokenProcesses[key] = true;
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(1.0));
    return chosen;
  },
  menus: function (pid) { var menu = axAttribute($.AXUIElementCreateApplication(pid), 'AXMenuBar'); return menu === null ? [] : [menu]; },
  describe: function (element) {
    var secure = axText(element, 'AXSubrole') === 'AXSecureTextField';
    var actions = Ref(), names = [];
    if (!secure && $.AXUIElementCopyActionNames(element, actions) === 0) names = ObjC.deepUnwrap(ObjC.castRefToObject(actions[0]));
    var selection = secure ? null : axAttribute(element, 'AXSelectedTextRange');
    var range = selection === null ? null : /location:(\d+) length:(\d+)/.exec(ObjC.unwrap(selection.description));
    var rawValue = secure ? null : axAttribute(element, 'AXValue');
    var value = rawValue === null ? null : ObjC.unwrap(rawValue);
    var enabled = axAttribute(element, 'AXEnabled'), expanded = axAttribute(element, 'AXExpanded'), orientation = axText(element, 'AXOrientation');
    return { role: axText(element, 'AXRole'), label: secure ? null : axText(element, 'AXTitle') || axText(element, 'AXDescription'), identifier: secure ? null : axText(element, 'AXIdentifier'), enabled: enabled === null ? null : Boolean(ObjC.unwrap(enabled)), expanded: expanded === null ? null : Boolean(ObjC.unwrap(expanded)), value: secure ? null : axText(element, 'AXValue'), fingerprint: secure ? null : valueFingerprint(value), truncated: typeof value === 'string' && value.length > 2000, selection: range === null ? null : range[1] + ':' + range[2], frame: axFrame(element), orientation: orientation, secure: secure, writable: !secure && writable(element, 'AXValue'), focusable: !secure && writable(element, 'AXFocused'), actions: names };
  },
  children: function (element, maximum) { return axChildren(element, 'AXChildren', maximum); },
  textRange: function (element, range, expectedFingerprint) {
    var value = axAttribute(element, 'AXValue');
    var text = value === null ? null : ObjC.unwrap(value);
    if (typeof text !== 'string' || !range || range[0] < 0 || range[1] < 1 || range[1] > 2000 || range[0] + range[1] > text.length) throw new Error('Expected an available text range of 1 to 2000 units within the field');
    var fingerprint = valueFingerprint(text);
    if (!fingerprint || fingerprint !== expectedFingerprint) throw new Error('The full text changed or cannot be compared; read_window again');
    return { text: text.slice(range[0], range[0] + range[1]), fingerprint: fingerprint };
  },
  set: function (element, attribute, value) {
    if (!writable(element, attribute)) throw new Error('The selected text attribute is not writable; no foreground fallback was used');
    return $.AXUIElementSetAttributeValue(element, $(attribute), $(value));
  },
  perform: function (element, action) { return $.AXUIElementPerformAction(element, $(action)); },
  manage: function (window, pid, operation) {
    if (['restore', 'minimize', 'focus'].indexOf(operation) === -1) throw new Error('Unsupported window operation');
    if (backgroundNative.userActive(pid)) throw new Error('The user is active in this app; no lifecycle input was sent');
    var desired = operation === 'minimize';
    var minimized = axAttribute(window, 'AXMinimized');
    if (minimized === null) throw new Error('Window minimized state is unavailable; nothing was done');
    if (Boolean(ObjC.unwrap(minimized)) !== desired && backgroundNative.set(window, 'AXMinimized', desired) !== 0) throw new Error('Window state request failed; effect may be partial, inspect before retrying');
    if (operation === 'focus') {
      if (writable(window, 'AXMain') && $.AXUIElementSetAttributeValue(window, $('AXMain'), $(true)) !== 0) throw new Error('Window main request failed; effect may be partial');
      if ($.AXUIElementPerformAction(window, $('AXRaise')) !== 0) throw new Error('Window raise request failed; effect may be partial');
      var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
      if (app.isNil() || !app.activateWithOptions(0)) throw new Error('App did not accept activation; window may already have changed');
    }
    var deadline = Date.now() + 1000, verified = false;
    do {
      var after = axAttribute(window, 'AXMinimized');
      verified = after !== null && Boolean(ObjC.unwrap(after)) === desired;
      if (operation === 'focus') {
        var focused = axAttribute($.AXUIElementCreateApplication(pid), 'AXFocusedWindow');
        verified = verified && focused !== null && Boolean($.CFEqual(focused, window)) && backgroundNative.status().pid === pid;
      }
      if (!verified && Date.now() < deadline) $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.05));
    } while (!verified && Date.now() < deadline);
    return { accepted: true, verified: verified };
  },
  range: function (element, range, text) {
    var value = axAttribute(element, 'AXValue');
    if (value === null || range[0] + range[1] > String(ObjC.unwrap(value)).length) throw new Error('The text range is outside the current value');
    if (text !== null) {
      var full = String(ObjC.unwrap(value));
      if (full.length > 1000000) throw new Error('The field exceeds the 1000000-unit editing bound');
      return backgroundNative.set(element, 'AXValue', full.slice(0, range[0]) + text + full.slice(range[0] + range[1]));
    }
    var storage = $.NSMutableData.dataWithLength(16);
    $.NSValue.valueWithRange({ location: range[0], length: range[1] }).getValueSize(storage.mutableBytes, 16);
    var selected = $.AXValueCreate(4, storage.bytes);
    var result = $.AXUIElementSetAttributeValue(element, $('AXSelectedTextRange'), selected);
    return result;
  },
  status: function () {
    var front = $.NSWorkspace.sharedWorkspace.frontmostApplication, cursor = $.CGEventGetLocation($.CGEventCreate(null));
    return { pid: front.isNil() ? null : front.processIdentifier, x: cursor.x, y: cursor.y };
  },
  userActive: function (pid) {
    var app = $.NSWorkspace.sharedWorkspace.frontmostApplication;
    if (app.isNil()) throw new Error('Human activity cannot be attributed; no input was sent');
    if (app.processIdentifier !== pid) return false;
    return Math.min($.CGEventSourceSecondsSinceLastEventType(1, 10), $.CGEventSourceSecondsSinceLastEventType(1, 1), $.CGEventSourceSecondsSinceLastEventType(1, 22)) < 3;
  }
};`;
