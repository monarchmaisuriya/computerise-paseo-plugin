// Fixed source shared by the real macOS adapter and the behavioral boundary tests.
export const BACKGROUND_PROGRAM = String.raw`
function runBackground(native, input) {
  var windows = native.windows();
  if (input.kind === 'list') return { windows: windows };
  var window = windows.filter(function (w) { return w.pid === input.pid && w.id === input.windowId; })[0];
  if (!window) throw new Error('The selected window is gone; list_windows and read_window again');
  if (input.identity && (window.instance !== input.identity.instance || window.bundleId !== input.identity.bundleId || JSON.stringify(window.within) !== JSON.stringify(input.identity.within))) throw new Error('The selected process changed; read_window again');
  var roots = native.roots(input.pid).filter(function (root) {
    var frame = native.describe(root).frame;
    return frame && Math.abs(frame[0] - window.x) < 1 && Math.abs(frame[1] - window.y) < 1 && Math.abs(frame[2] - window.width) < 1 && Math.abs(frame[3] - window.height) < 1;
  });
  if (roots.length !== 1) throw new Error('The accessibility window cannot be matched uniquely; nothing was done');
  var queue = [roots[0]], refs = [], elements = [], deadline = Date.now() + 5000;
  while (queue.length && elements.length < 200) {
    if (Date.now() >= deadline) throw new Error('The selected window took too long to read; nothing was done');
    var ref = queue.shift(), element = native.describe(ref);
    refs.push(ref);
    elements.push(element);
    if (!element.secure) queue = queue.concat(native.children(ref));
  }
  if (input.kind === 'read') return { window: window, elements: elements, cut: queue.length > 0 };
  var expected = input.expected, index = input.element - 1, current = elements[index];
  if (!current || JSON.stringify(current) !== JSON.stringify(expected)) throw new Error('The selected control changed; read_window again');
  if (current.secure) throw new Error('Secure controls cannot be read or edited');
  if (JSON.stringify(window) !== JSON.stringify(input.window)) throw new Error('The selected window changed; read_window again');
  var live = native.windows().filter(function (w) { return w.pid === window.pid && w.id === window.id; })[0];
  if (!live || JSON.stringify(live) !== JSON.stringify(window)) throw new Error('The selected window changed before input; nothing was done');
  var before = native.status(), target = refs[index], result;
  if (JSON.stringify(native.describe(target)) !== JSON.stringify(expected)) throw new Error('The selected control changed immediately before input; nothing was done');
  var actions = { press: 'AXPress', scroll_up: 'AXScrollUp', scroll_down: 'AXScrollDown', scroll_left: 'AXScrollLeft', scroll_right: 'AXScrollRight' };
  if (input.action === 'set_value' || input.action === 'insert_text') {
    if (current.truncated) throw new Error('The control value is too long to compare safely; no text was changed');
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
function axChildren(element, name) {
  var children = axAttribute(element, name), result = [];
  if (children !== null) for (var i = 0; i < children.count; i++) result.push(children.objectAtIndex(i));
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
var backgroundNative = {
  windows: function () {
    var raw = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))), out = [];
    for (var i = 0; i < raw.length; i++) {
      var w = raw[i], b = w.kCGWindowBounds;
      if (w.kCGWindowLayer !== 0 || b.Width < 1 || b.Height < 1) continue;
      var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(w.kCGWindowOwnerPID);
      if (app.isNil()) continue;
      if (app.launchDate.isNil()) continue;
      out.push({ id: w.kCGWindowNumber, pid: w.kCGWindowOwnerPID, instance: String(app.launchDate.timeIntervalSince1970), name: ObjC.unwrap(app.localizedName) || '', bundleId: ObjC.unwrap(app.bundleIdentifier) || null, within: runningAppWithin(app), title: w.kCGWindowName || '', x: b.X, y: b.Y, width: b.Width, height: b.Height });
    }
    return out;
  },
  roots: function (pid) {
    if (!$.AXIsProcessTrusted()) throw new Error('Accessibility permission is required for background window control');
    var app = $.AXUIElementCreateApplication(pid);
    $.AXUIElementSetMessagingTimeout(app, 1.0);
    return axChildren(app, 'AXWindows');
  },
  describe: function (element) {
    var secure = axText(element, 'AXSubrole') === 'AXSecureTextField';
    var actions = Ref(), names = [];
    if (!secure && $.AXUIElementCopyActionNames(element, actions) === 0) names = ObjC.deepUnwrap(ObjC.castRefToObject(actions[0]));
    var selection = secure ? null : axAttribute(element, 'AXSelectedTextRange');
    var range = selection === null ? null : /location:(\d+) length:(\d+)/.exec(ObjC.unwrap(selection.description));
    var rawValue = secure ? null : axAttribute(element, 'AXValue');
    var value = rawValue === null ? null : ObjC.unwrap(rawValue);
    return { role: axText(element, 'AXRole'), label: secure ? null : axText(element, 'AXTitle') || axText(element, 'AXDescription'), value: secure ? null : axText(element, 'AXValue'), truncated: typeof value === 'string' && value.length > 2000, selection: range === null ? null : range[1] + ':' + range[2], frame: axFrame(element), secure: secure, writable: !secure && writable(element, 'AXValue'), actions: names };
  },
  children: function (element) { return axChildren(element, 'AXChildren'); },
  set: function (element, attribute, value) {
    if (!writable(element, attribute)) throw new Error('The selected text attribute is not writable; no foreground fallback was used');
    return $.AXUIElementSetAttributeValue(element, $(attribute), $(value));
  },
  perform: function (element, action) { return $.AXUIElementPerformAction(element, $(action)); },
  status: function () {
    var front = $.NSWorkspace.sharedWorkspace.frontmostApplication, cursor = $.CGEventGetLocation($.CGEventCreate(null));
    return { pid: front.isNil() ? null : front.processIdentifier, x: cursor.x, y: cursor.y };
  }
};`;
