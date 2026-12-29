import { BACKGROUND_NATIVE, BACKGROUND_PROGRAM, NO_INPUT_MARKER, PROMPT_GUARD } from "./background-scripts";

// Fixed JXA programs run with `osascript -l JavaScript -e <script> <json>`. Model text never becomes
// script source: each program reads its one argument with JSON.parse and prints one JSON value.
// Event type, button, and flag numbers are CoreGraphics constants written out, because the JXA
// bridge does not expose every enum. Permission traps are in the plan's part 1 results.

// Pasted into every script that identifies an app. within lists the bundle ids of the app bundles
// that contain the app, innermost first, so a helper such as Passwords' menu-bar extra
// (Passwords.app/Contents/Library/LoginItems/PasswordsMenuBarExtra.app) is blocked like Passwords.
export const ENCLOSING_APPS = String.raw`
function enclosingBundleIds(path) {
  var parts = path.replace(/\/+$/, '').split('/'), ids = [];
  for (var i = parts.length - 2; i > 0; i--) {
    if (!/\.app$/.test(parts[i])) continue;
    var bundle = $.NSBundle.bundleWithPath(parts.slice(0, i + 1).join('/'));
    var id = bundle.isNil() ? null : (ObjC.unwrap(bundle.bundleIdentifier) || null);
    if (id !== null) ids.push(id);
  }
  return ids;
}
function runningAppWithin(app) {
  if (app.isNil() || app.bundleURL.isNil()) return [];
  return enclosingBundleIds(ObjC.unwrap(app.bundleURL.path));
}`;

const DISPLAY_LAYOUT = String.raw`
function desktopDisplays() {
  var screens = $.NSScreen.screens, height = screens.objectAtIndex(0).frame.size.height, out = [];
  for (var i = 0; i < screens.count; i++) {
    var s = screens.objectAtIndex(i);
    out.push({ id: Number(ObjC.unwrap(s.deviceDescription.objectForKey('NSScreenNumber'))),
      x: s.frame.origin.x, y: height - s.frame.origin.y - s.frame.size.height,
      width: s.frame.size.width, height: s.frame.size.height, scale: s.backingScaleFactor });
  }
  return out;
}
function displayLayoutKey(displays) {
  return JSON.stringify({primary:displays[0].id,displays:displays.slice().sort(function(a,b) { return a.id-b.id; })});
}`;

const status = String.raw`
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
ObjC.import('ApplicationServices');
${ENCLOSING_APPS}
${DISPLAY_LAYOUT}
function run() {
  var p = $.CGEventGetLocation($.CGEventCreate(null));
  var app = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  var front = app.isNil() ? null : {
    name: ObjC.unwrap(app.localizedName) || '',
    bundleId: ObjC.unwrap(app.bundleIdentifier) || null,
    within: runningAppWithin(app),
    pid: app.processIdentifier
  };
  // The display screencapture -m captures and point coordinates start on; mainScreen is the one
  // with keyboard focus, which on several displays may be another.
  var screen = $.NSScreen.screens.objectAtIndex(0);
  return JSON.stringify({
    trusted: $.AXIsProcessTrusted(),
    cursor: { x: p.x, y: p.y },
    front: front,
    display: { width: screen.frame.size.width, height: screen.frame.size.height, scale: screen.backingScaleFactor },
    displays: desktopDisplays()
  });
}`;

// The owner of the window a mouse-down at (x, y) would hit, by macOS's own hit test, or null. The
// topmost window in the window list is not it: Notification Centre keeps an opaque, click-through,
// full-screen window at layer 21. The hit test returns 0 until NSApplication connects to the window
// server. It takes Cocoa coordinates, whose origin is the bottom-left of the main display. Needs
// AppKit, CoreGraphics, and ENCLOSING_APPS.
// The Window Server draws the whole menu bar as one window, so there the owner is the app whose item
// accessibility reports at the point; with none, the Window Server stays the owner and is refused.
export const WINDOW_OWNER_AT = String.raw`
ObjC.import('ApplicationServices');
var MENU_BAR_LAYER = 24;
function menuBarItemApp(x, y) {
  var system = $.AXUIElementCreateSystemWide(), item = Ref(), pid = Ref('int');
  $.AXUIElementSetMessagingTimeout(system, 1.0);
  if ($.AXUIElementCopyElementAtPosition(system, x, y, item) !== 0) return null;
  if ($.AXUIElementGetPid(ObjC.castRefToObject(item[0]), pid) !== 0) return null;
  var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid[0]);
  return app.isNil() ? null : { pid: pid[0], app: app };
}
function windowOwnerAt(x, y) {
  $.NSApplication.sharedApplication;
  var mainHeight = $.NSScreen.screens.objectAtIndex(0).frame.size.height;
  var hit = Number($.NSWindow.windowNumberAtPointBelowWindowWithWindowNumber({ x: x, y: mainHeight - y }, 0));
  if (hit === 0) return null;
  var onScreenOnly = 1;
  var windows = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(onScreenOnly, 0)));
  for (var i = 0; i < windows.length; i++) {
    var w = windows[i];
    if (w.kCGWindowNumber !== hit) continue;
    var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(w.kCGWindowOwnerPID);
    var item = app.isNil() && w.kCGWindowLayer === MENU_BAR_LAYER ? menuBarItemApp(x, y) : null;
    if (item) app = item.app;
    return {
      pid: item ? item.pid : w.kCGWindowOwnerPID,
      name: (item ? ObjC.unwrap(app.localizedName) : w.kCGWindowOwnerName) || '',
      bundleId: app.isNil() ? null : (ObjC.unwrap(app.bundleIdentifier) || null),
      within: runningAppWithin(app),
      layer: w.kCGWindowLayer
    };
  }
  return null;
}`;

const windowAt = String.raw`
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
${ENCLOSING_APPS}
${WINDOW_OWNER_AT}
${DISPLAY_LAYOUT}
function run(argv) {
  var input = JSON.parse(argv[0]);
  return JSON.stringify(windowOwnerAt(input.x, input.y));
}`;

// Moves, clicks, drags, or scrolls, then prints where the pointer ended up. Without Accessibility,
// macOS drops posted events silently, so the caller compares this read-back with the target. Before
// the first event, each expected point must still be over a window of the app the caller checked;
// a window that appeared there since (even a few seconds earlier, during the caller's reads) stops
// the action with nothing posted.
const pointer = String.raw`
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
${ENCLOSING_APPS}
${WINDOW_OWNER_AT}
${DISPLAY_LAYOUT}
${PROMPT_GUARD}
var MOVED = 5, DOWN = [1, 3, 25], UP = [2, 4, 26], LEFT_DRAGGED = 6, CLICK_STATE = 1, HID_TAP = 0, LINE_UNITS = 1;
var promptOwners = null, postedEvents = 0;
// Checked before every pointer event, so a prompt that opens mid-drag stops the rest of the gesture.
function requireNoPrompt() {
  var progress = postedEvents === 0 ? null : 'the gesture stopped after ' + postedEvents + ' pointer events';
  if (escapeHeld()) throw escapeRefusal(progress);
  var owner = promptOnScreen(promptOwners);
  if (owner) throw promptRefusal(owner, progress);
}
function post(type, x, y, button, flags, clickState) {
  requireNoPrompt();
  postedEvents++;
  var e = $.CGEventCreateMouseEvent(null, type, { x: x, y: y }, button);
  if (clickState > 0) $.CGEventSetIntegerValueField(e, CLICK_STATE, clickState);
  $.CGEventSetFlags(e, flags);
  $.CGEventPost(HID_TAP, e);
  delay(0.02);
}
function run(argv) {
  var a = JSON.parse(argv[0]);
  promptOwners = a.promptOwners;
  postedEvents = 0;
  if (a.layout && displayLayoutKey(desktopDisplays()) !== displayLayoutKey(a.layout)) throw new Error('The display layout changed before input; take a fresh screenshot');
  for (var i = 0; i < a.expect.length; i++) {
    var e = a.expect[i], o = windowOwnerAt(e.x, e.y);
    if (o === null || (e.pid !== undefined && o.pid !== e.pid) || o.bundleId !== e.bundleId || JSON.stringify(o.within) !== JSON.stringify(e.within)) {
      throw new Error('The window under (' + e.x + ', ' + e.y + ') changed before the input, so nothing was done; take a new screenshot');
    }
  }
  if (a.action === 'move') {
    post(MOVED, a.x, a.y, 0, 0, 0);
  } else if (a.action === 'click') {
    post(MOVED, a.x, a.y, 0, a.flags, 0);
    for (var n = 1; n <= a.count; n++) {
      post(DOWN[a.button], a.x, a.y, a.button, a.flags, n);
      post(UP[a.button], a.x, a.y, a.button, a.flags, n);
    }
  } else if (a.action === 'drag') {
    var steps = 20;
    post(MOVED, a.from.x, a.from.y, 0, 0, 0);
    post(DOWN[0], a.from.x, a.from.y, 0, 0, 1);
    for (var s = 1; s <= steps; s++) {
      post(LEFT_DRAGGED, a.from.x + (a.to.x - a.from.x) * s / steps, a.from.y + (a.to.y - a.from.y) * s / steps, 0, 0, 0);
    }
    post(UP[0], a.to.x, a.to.y, 0, 0, 1);
  } else if (a.action === 'scroll') {
    post(MOVED, a.x, a.y, 0, 0, 0);
    for (var t = 0; t < a.ticks; t++) {
      requireNoPrompt();
      postedEvents++;
      $.CGEventPost(HID_TAP, $.CGEventCreateScrollWheelEvent2(null, LINE_UNITS, 2, a.dy, a.dx, 0));
      delay(0.02);
    }
  } else {
    throw new Error('Unknown pointer action ' + a.action);
  }
  var p = $.CGEventGetLocation($.CGEventCreate(null));
  return JSON.stringify({ x: p.x, y: p.y });
}`;

// Text goes as one UTF-16 unit per key event, which typed emoji and quotes exactly in the spike.
// Keys go to whichever app is in front, so the app the caller checked is checked again before the
// first key and before every character after it: if the user brings another app forward mid-typing (say a
// terminal), the rest is never posted. The error names the app and counts keys, never the text.
const keyboard = String.raw`
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
${PROMPT_GUARD}
var HID_TAP = 0, PROMPT_CHECK_EVERY = 10;
// A prompt that takes key focus also changes the front app, which the check below catches on every
// character. The window list is read before the first unit and every tenth after it, which keeps
// typing within its time budget (one read takes about 4 ms).
// Escape is checked before every key. The window list and the focused control are read before the
// first unit and every tenth after it; a password field is refused outside Bypass (allowSecure).
function requireNoPromptBefore(a, pid, done, total, what) {
  var progress = done === 0 ? null : what + ' stopped after ' + done + ' of ' + total + (what === 'typing' ? ' characters' : '');
  if (escapeHeld()) throw escapeRefusal(progress);
  if (done % PROMPT_CHECK_EVERY !== 0 && what === 'typing') return;
  var owner = promptOnScreen(a.promptOwners);
  if (owner) throw promptRefusal(owner, progress);
  if (!a.allowSecureField && pid !== undefined && secureFieldFocused(pid)) throw new Error((progress ? '' : '${NO_INPUT_MARKER}') + 'A password field has keyboard focus; ' + (progress || 'no input was sent') + '. Agents do not type into password fields outside Bypass');
}
function requireReceiver(receiver, receiverPid, done, total, what) {
  $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.001));
  var app = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  var front = app.isNil() ? null : (ObjC.unwrap(app.bundleIdentifier) || null);
  if (front !== receiver) throw new Error((front || 'No app') + ' is in front instead of ' + receiver + '; ' + what + ' stopped after ' + done + ' of ' + total + (what === 'typing' ? ' characters' : ' presses'));
  if (receiverPid !== undefined && app.processIdentifier !== receiverPid) throw new Error('The foreground process changed instead of ' + receiverPid + '; ' + what + ' stopped after ' + done + ' of ' + total + (what === 'typing' ? ' characters' : ' presses'));
}
function requireInputSource(expected) {
  if (expected === undefined) return;
  ObjC.import('Carbon');
  var source=$.TISCopyCurrentKeyboardInputSource();
  var current=ObjC.unwrap(ObjC.castRefToObject($.TISGetInputSourceProperty(source,$.kTISPropertyInputSourceID)));
  if (current !== expected) throw new Error('Keyboard input source changed; resolve the shortcut again before input');
}
function postKey(code, down, flags, unit) {
  var e = $.CGEventCreateKeyboardEvent(null, code, down);
  if (unit !== undefined) {
    var buf = Ref('unsigned short');
    buf[0] = unit;
    $.CGEventKeyboardSetUnicodeString(e, 1, buf);
  }
  $.CGEventSetFlags(e, flags);
  $.CGEventPost(HID_TAP, e);
}
function run(argv) {
  var a = JSON.parse(argv[0]);
  if (a.kind === 'text') {
    for (var i = 0; i < a.units.length; i++) {
      requireNoPromptBefore(a, a.receiverPid, i, a.units.length, 'typing');
      requireReceiver(a.receiver, a.receiverPid, i, a.units.length, 'typing');
      postKey(0, true, 0, a.units[i]);
      postKey(0, false, 0, a.units[i]);
      delay(0.01);
    }
  } else if (a.kind === 'key') {
    for (var r = 0; r < a.repeat; r++) {
      requireNoPromptBefore(a, a.receiverPid, r, a.repeat, 'key presses');
      requireReceiver(a.receiver, a.receiverPid, r, a.repeat, 'key presses');
      requireInputSource(a.sourceId);
      postKey(a.code, true, a.flags);
      postKey(a.code, false, a.flags);
      delay(0.03);
    }
  } else {
    throw new Error('Unknown keyboard input ' + a.kind);
  }
  return JSON.stringify({ posted: true });
}`;

// Shows macOS's own Accessibility prompt for the app running this script (Paseo) when it is not yet
// trusted. The option key is written out: the bridged constant is not a plain string in JXA.
const promptAccessibility = String.raw`
ObjC.import('ApplicationServices');
function run() {
  var options = $.NSDictionary.dictionaryWithObjectForKey($.NSNumber.numberWithBool(true), $('AXTrustedCheckOptionPrompt'));
  return JSON.stringify({ trusted: $.AXIsProcessTrustedWithOptions(options) });
}`;

const activate = String.raw`
ObjC.import('AppKit');
function run(argv) {
  var input = JSON.parse(argv[0]);
  var apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(input.bundleId);
  if (apps.count === 0) return JSON.stringify({ running: false, activated: false });
  var ignoringOtherApps = 2;
  return JSON.stringify({ running: true, activated: apps.objectAtIndex(0).activateWithOptions(ignoringOtherApps) });
}`;

const resolveApp = String.raw`
ObjC.import('AppKit');
${ENCLOSING_APPS}
function run(argv) {
  var input = JSON.parse(argv[0]);
  var path = $.NSWorkspace.sharedWorkspace.fullPathForApplication(input.name);
  if (path.isNil()) return JSON.stringify(null);
  var bundle = $.NSBundle.bundleWithPath(path);
  var bundleId = bundle.isNil() ? null : (ObjC.unwrap(bundle.bundleIdentifier) || null);
  return JSON.stringify(bundleId === null ? null : { bundleId: bundleId, path: ObjC.unwrap(path), within: enclosingBundleIds(ObjC.unwrap(path)) });
}`;

// Regular apps that are running but have no window on screen: on another desktop (Space), minimised,
// or hidden. Background window tools cannot reach them; open_app brings one forward.
const offscreenApps = String.raw`
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
${ENCLOSING_APPS}
function run() {
  var raw = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))), shown = {};
  for (var i = 0; i < raw.length; i++) if (raw[i].kCGWindowLayer === 0) shown[raw[i].kCGWindowOwnerPID] = true;
  var apps = ObjC.unwrap($.NSWorkspace.sharedWorkspace.runningApplications), out = [];
  for (var j = 0; j < apps.length; j++) {
    var app = apps[j];
    // JXA hands enum values back as strings ("0" is a regular app with a Dock icon).
    if (Number(app.activationPolicy) !== 0 || shown[app.processIdentifier]) continue;
    out.push({ pid: app.processIdentifier, name: ObjC.unwrap(app.localizedName) || '', bundleId: ObjC.unwrap(app.bundleIdentifier) || null, within: runningAppWithin(app), hidden: Boolean(app.hidden) });
  }
  return JSON.stringify({ apps: out });
}`;

// Reads the front window's controls through the Accessibility API directly. System Events hung for
// 30 seconds in the spike. Copied values are untyped Refs and go through castRefToObject;
// AXValueGetValue rejects JXA Refs, so frames are parsed from the AXValue description text.
const uiSnapshot = String.raw`
ObjC.import('ApplicationServices');
function run(argv) {
  var input = JSON.parse(argv[0]);
  var deadline = Date.now() + input.budgetMs;
  var app = $.AXUIElementCreateApplication(input.pid);
  function attr(el, name) {
    var ref = Ref();
    if ($.AXUIElementCopyAttributeValue(el, $(name), ref) !== 0) return null;
    return ObjC.castRefToObject(ref[0]);
  }
  function text(el, name) {
    var v = attr(el, name);
    if (v === null) return null;
    var js = ObjC.unwrap(v);
    if (typeof js === 'string') return js.slice(0, 200);
    if (typeof js === 'number' || typeof js === 'boolean') return String(js);
    return null;
  }
  function frame(el) {
    var pos = attr(el, 'AXPosition'), size = attr(el, 'AXSize');
    if (pos === null || size === null) return null;
    var p = /x:(-?[\d.]+) y:(-?[\d.]+)/.exec(ObjC.unwrap(pos.description));
    var s = /w:([\d.]+) h:([\d.]+)/.exec(ObjC.unwrap(size.description));
    if (!p || !s) return null;
    return [Number(p[1]), Number(p[2]), Number(s[1]), Number(s[2])];
  }
  function describe(el) {
    return {
      role: text(el, 'AXRole'),
      label: text(el, 'AXTitle') || text(el, 'AXDescription'),
      value: text(el, 'AXSubrole') === 'AXSecureTextField' ? null : text(el, 'AXValue'),
      frame: frame(el)
    };
  }
  function children(el) {
    var kids = attr(el, 'AXChildren'), out = [];
    if (kids !== null) for (var i = 0; i < kids.count; i++) out.push(kids.objectAtIndex(i));
    return out;
  }
  var elements = [], cut = false;
  var root = attr(app, 'AXFocusedWindow');
  if (root === null) {
    var windows = attr(app, 'AXWindows');
    if (windows !== null && windows.count > 0) root = windows.objectAtIndex(0);
  }
  var queue = root === null ? [] : [root];
  while (queue.length > 0) {
    if (elements.length >= input.max || Date.now() > deadline) { cut = true; break; }
    var el = queue.shift();
    elements.push(describe(el));
    queue = queue.concat(children(el));
  }
  var menuBar = attr(app, 'AXMenuBar');
  var menus = menuBar === null ? [] : children(menuBar);
  for (var m = 0; m < menus.length; m++) {
    if (elements.length >= input.max || Date.now() > deadline) { cut = true; break; }
    elements.push(describe(menus[m]));
  }
  return JSON.stringify({ elements: elements, cut: cut });
}`;

// The on-screen windows of one process, back to front, with their bounds in points.
const windowsOf = String.raw`
ObjC.import('CoreGraphics');
function run(argv) {
  var a = JSON.parse(argv[0]);
  var onScreenOnly = 1, excludeDesktop = 16;
  var windows = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(onScreenOnly | excludeDesktop, 0)));
  var mine = [];
  for (var i = windows.length - 1; i >= 0; i--) {
    var w = windows[i], b = w.kCGWindowBounds;
    if (w.kCGWindowOwnerPID !== a.pid || b.Width < 1 || b.Height < 1) continue;
    mine.push({ id: w.kCGWindowNumber, x: b.X, y: b.Y, width: b.Width, height: b.Height });
  }
  return JSON.stringify(mine);
}`;

// Every on-screen window of every process, with its app's bundle id (null when unknown), the apps
// that contain it, and its bounds in points. Owners and bounds are readable without Screen Recording.
// Desktop-level windows are included: a display capture shows them (Finder's desktop icons), so an
// app hidden from view must have them blacked out too.
const onScreenWindows = String.raw`
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
${ENCLOSING_APPS}
function run() {
  var onScreenOnly = 1;
  var windows = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(onScreenOnly, 0)));
  var apps = {}, out = [];
  for (var i = 0; i < windows.length; i++) {
    var w = windows[i], b = w.kCGWindowBounds, pid = w.kCGWindowOwnerPID;
    if (b.Width < 1 || b.Height < 1) continue;
    if (!Object.prototype.hasOwnProperty.call(apps, pid)) {
      var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
      apps[pid] = { bundleId: app.isNil() ? null : (ObjC.unwrap(app.bundleIdentifier) || null), within: runningAppWithin(app) };
    }
    out.push({ id: w.kCGWindowNumber, bundleId: apps[pid].bundleId, within: apps[pid].within, x: b.X, y: b.Y, width: b.Width, height: b.Height });
  }
  return JSON.stringify(out);
}`;

// Draws already-captured images onto a black canvas covering a region of the main display, at
// their real positions, so a coordinate read off the image is still the point to click; then
// paints each hide rectangle black over them. The canvas has its origin at the bottom left, while
// window bounds have theirs at the top left.
const compose = String.raw`
ObjC.import('AppKit');
function run(argv) {
  var a = JSON.parse(argv[0]);
  var x0 = a.region[0], y0 = a.region[1], width = (a.region[2] - x0) * a.scale, height = (a.region[3] - y0) * a.scale;
  var rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, width, height, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
  var sourceOver = 2, wholeImage = { origin: { x: 0, y: 0 }, size: { width: 0, height: 0 } };
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
  $.NSColor.blackColor.setFill;
  $.NSRectFill({ origin: { x: 0, y: 0 }, size: { width: width, height: height } });
  for (var i = 0; i < a.layers.length; i++) {
    var l = a.layers[i];
    var image = $.NSImage.alloc.initWithContentsOfFile(l.file);
    if (image.isNil()) throw new Error('Could not read the captured image of a window');
    image.drawInRectFromRectOperationFraction({ origin: { x: (l.x - x0) * a.scale, y: height - (l.y - y0 + l.height) * a.scale }, size: { width: l.width * a.scale, height: l.height * a.scale } }, wholeImage, sourceOver, 1);
  }
  $.NSColor.blackColor.setFill;
  for (var h = 0; h < a.hide.length; h++) {
    var r = a.hide[h];
    $.NSRectFill({ origin: { x: (r.x - x0) * a.scale, y: height - (r.y - y0 + r.height) * a.scale }, size: { width: r.width * a.scale, height: r.height * a.scale } });
  }
  $.NSGraphicsContext.restoreGraphicsState;
  var jpeg = 3;
  if (!rep.representationUsingTypeProperties(jpeg, $({ NSImageCompressionFactor: 0.7 })).writeToFileAtomically(a.out, true)) throw new Error('Could not write the composed screenshot');
  return JSON.stringify({ written: true });
}`;

const background = `${PROMPT_GUARD}\n${BACKGROUND_NATIVE}\n${ENCLOSING_APPS}\n${BACKGROUND_PROGRAM}\nfunction run(argv) { return JSON.stringify(runBackground(backgroundNative, JSON.parse(argv[0]))); }`;
const humanActivity = String.raw`
ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run() {
  var app = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  var idle = Math.min($.CGEventSourceSecondsSinceLastEventType(1, 10), $.CGEventSourceSecondsSinceLastEventType(1, 1), $.CGEventSourceSecondsSinceLastEventType(1, 22));
  // Right and other button down, pointer moved, left, right and other button dragged, modifier keys.
  var any = [3, 25, 5, 6, 7, 27, 12].reduce(function (least, type) { return Math.min(least, $.CGEventSourceSecondsSinceLastEventType(1, type)); }, idle);
  return JSON.stringify({ pid: app.isNil() ? null : app.processIdentifier, idleSeconds: idle, anySeconds: any });
}`;

const recognizeText = String.raw`
function run(argv) {
  ObjC.import('Foundation');
  ObjC.import('ImageIO');
  ObjC.import('Vision');
  var input = JSON.parse(argv[0]);
  var data = $.NSData.dataWithContentsOfFile($(input.file));
  if (data.isNil()) throw new Error('Capture image cannot be decoded');
  var source = $.CGImageSourceCreateWithData(data, null);
  if (!source) throw new Error('Capture image is unavailable');
  var props = ObjC.deepUnwrap(ObjC.castRefToObject($.CGImageSourceCopyPropertiesAtIndex(source, 0, null)));
  if (!props || !(props.PixelWidth > 0) || !(props.PixelHeight > 0) || props.PixelWidth > 32768 || props.PixelHeight > 32768 || props.PixelWidth * props.PixelHeight > 40000000) throw new Error('Decoded capture image exceeds recognition bounds');
  var request = $.VNRecognizeTextRequest.alloc.init;
  var handler = $.VNImageRequestHandler.alloc.initWithDataOptions(data, $.NSDictionary.dictionary);
  var requests = $.NSMutableArray.array;
  requests.addObject(request);
  var error = Ref();
  if (!handler.performRequestsError(requests, error)) throw new Error('Capture text recognition failed');
  var output = [], cut = request.results.count > 200;
  for (var i = 0; i < Math.min(request.results.count, 200); i++) {
    var observation = request.results.objectAtIndex(i), candidate = observation.topCandidates(1).firstObject;
    if (candidate.isNil()) continue;
    var text = ObjC.unwrap(candidate.string);
    if (text.length > 2000) cut = true;
    output.push({ text: text.slice(0, 2000), confidence: Number(candidate.confidence),
      x: observation.boundingBox.origin.x, y: observation.boundingBox.origin.y,
      width: observation.boundingBox.size.width, height: observation.boundingBox.size.height });
  }
  return JSON.stringify({ observations: output, cut: cut });
}`;

const resolveKey = String.raw`
function run(argv) {
  ObjC.import('AppKit');
  ObjC.import('Carbon');
  var a=JSON.parse(argv[0]);
  function sourceId() {var s=$.TISCopyCurrentKeyboardInputSource();return ObjC.unwrap(ObjC.castRefToObject($.TISGetInputSourceProperty(s,$.kTISPropertyInputSourceID)));}
  var activeSource=$.TISCopyCurrentKeyboardInputSource();
  var sourceType=ObjC.unwrap(ObjC.castRefToObject($.TISGetInputSourceProperty(activeSource,$.kTISPropertyInputSourceType)));
  if(sourceType!=='TISTypeKeyboardLayout') throw new Error('Current shortcut resolution requires a direct keyboard layout, not a composition input method');
  var id=sourceId(), found=null;
  if (a.code !== undefined) found={code:a.code,flags:a.flags,sourceId:id};
  else {
    for(var shift=0;shift<2 && found===null;shift++) {
      for(var code=0;code<128;code++) {
        var event=$.NSEvent.keyEventWithTypeLocationModifierFlagsTimestampWindowNumberContextCharactersCharactersIgnoringModifiersIsARepeatKeyCode(10,{x:0,y:0},0,0,0,null,'','',false,code);
        if(event.isNil()) continue;
        var translated=event.charactersByApplyingModifiers(shift ? 131072 : 0);
        if(!translated.isNil() && ObjC.unwrap(translated)===a.key) {found={code:code,flags:a.flags | (shift ? 131072 : 0),sourceId:id};break;}
      }
    }
  }
  if(sourceId()!==id) throw new Error('Keyboard input source changed during shortcut resolution');
  if(found===null) throw new Error('The active keyboard source cannot resolve this printable shortcut; use explicit physical-us or type text');
  return JSON.stringify(found);
}`;

export const SCRIPTS = { status, windowAt, pointer, keyboard, activate, resolveApp, offscreenApps, uiSnapshot, windowsOf, onScreenWindows, compose, promptAccessibility, background, humanActivity, recognizeText, resolveKey } as const;
export type ScriptName = keyof typeof SCRIPTS;

// One long-lived osascript that runs the fixed programs above on request, so each call costs about
// a millisecond instead of a new process. Every program is compiled in at start; requests carry only
// a name and a JSON input. Protocol: one JSON line in ({ id, name, input }), one JSON line out
// ({ id, out } or { id, error }). Before every request the run loop is pumped, because a process
// that never runs it keeps reporting the app that was in front earlier (checked 2026-10-25).
// It exits when stdin closes, so it never outlives the plugin process.
export function hostProgram(scripts: Record<string, string> = SCRIPTS): string {
  const programs = Object.entries(scripts)
    .map(([name, source]) => `PROGRAMS[${JSON.stringify(name)}] = (function () {\n${source}\nreturn run;\n})();`)
    .join("\n");
  return String.raw`
ObjC.import('Foundation');
var PROGRAMS = {}, CURRENT_STOP_FILE = null;
// True once the plugin asked the running request to stop (Stop, cancel or its deadline). Only requests
// sent with a stop grace have a file to watch; a program polls this where it must clean up first.
function stopRequested() {
  return CURRENT_STOP_FILE !== null && Boolean($.NSFileManager.defaultManager.fileExistsAtPath(CURRENT_STOP_FILE));
}
${programs}
function send(out, reply) {
  out.writeData($(JSON.stringify(reply) + '\n').dataUsingEncoding($.NSUTF8StringEncoding));
}
function run() {
  var stdin = $.NSFileHandle.fileHandleWithStandardInput, out = $.NSFileHandle.fileHandleWithStandardOutput, buffered = '';
  while (true) {
    var data = stdin.availableData;
    if (Number(data.length) === 0) return;
    buffered += ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
    var end;
    while ((end = buffered.indexOf('\n')) >= 0) {
      var request = JSON.parse(buffered.slice(0, end));
      buffered = buffered.slice(end + 1);
      $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.005));
      CURRENT_STOP_FILE = typeof request.stopFile === 'string' ? request.stopFile : null;
      try {
        send(out, { id: request.id, out: PROGRAMS[request.name]([JSON.stringify(request.input)]) });
      } catch (error) {
        send(out, { id: request.id, error: String(error && error.message ? error.message : error) });
      }
      CURRENT_STOP_FILE = null;
    }
  }
}`;
}
