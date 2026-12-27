import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { WINDOW_OWNER_AT } from "./engine-scripts";

type App = { pid: number; name: string; bundleId: string | null; within: string[] };
const MISA: App = { pid: 2934, name: "Misa", bundleId: "dev.misa.app", within: [] };
const HELPER: App = { pid: 46, name: "PasswordsMenuBarExtra", bundleId: "com.apple.Passwords.MenuBarExtra", within: ["com.apple.Passwords"] };
const MENU_BAR = { kCGWindowNumber: 5, kCGWindowOwnerPID: 420, kCGWindowOwnerName: "Window Server", kCGWindowLayer: 24 };

// Runs the shipped function against a stand-in for the few macOS calls it makes. itemPid is the process
// accessibility reports at the point, or null when it finds nothing there.
function ownerAt(window: typeof MENU_BAR, apps: App[], itemPid: number | null) {
  const asked: unknown[] = [];
  const nil = { isNil: () => true };
  const $ = {
    NSApplication: { sharedApplication: null },
    NSScreen: { screens: { objectAtIndex: () => ({ frame: { size: { height: 982 } } }) } },
    NSWindow: { windowNumberAtPointBelowWindowWithWindowNumber: () => window.kCGWindowNumber },
    CGWindowListCopyWindowInfo: () => [window],
    NSRunningApplication: {
      runningApplicationWithProcessIdentifier: (pid: number) => {
        const app = apps.find((candidate) => candidate.pid === pid);
        return app ? { isNil: () => false, bundleIdentifier: app.bundleId, localizedName: app.name, within: app.within } : nil;
      },
    },
    AXUIElementCreateSystemWide: () => "system",
    AXUIElementSetMessagingTimeout: () => 0,
    AXUIElementCopyElementAtPosition: (_system: unknown, x: number, y: number, ref: unknown[]) => { asked.push([x, y]); ref[0] = "item"; return itemPid === null ? -25200 : 0; },
    AXUIElementGetPid: (_item: unknown, ref: unknown[]) => { ref[0] = itemPid; return 0; },
  };
  const ObjC = { import: () => undefined, unwrap: (value: unknown) => value, deepUnwrap: (value: unknown) => value, castRefToObject: (value: unknown) => value };
  const context = { $, ObjC, Ref: () => [], runningAppWithin: (app: { isNil(): boolean; within?: string[] }) => (app.isNil() ? [] : app.within) };
  return { owner: JSON.parse(JSON.stringify(runInNewContext(`${WINDOW_OWNER_AT}\nwindowOwnerAt(1003, 15)`, context))), asked };
}

describe("the app that receives a click at a point", () => {
  it("is the app whose item is there in the menu bar, not the Window Server that draws the bar", () => {
    expect(ownerAt(MENU_BAR, [MISA], MISA.pid)).toEqual({ owner: { ...MISA, layer: 24 }, asked: [[1003, 15]] });
  });

  it("keeps the containing app of a menu-bar helper, so a blocked app's icon stays blocked", () => {
    expect(ownerAt(MENU_BAR, [HELPER], HELPER.pid).owner).toEqual({ ...HELPER, layer: 24 });
  });

  it("stays the unidentified Window Server when accessibility finds no app there, so the click is refused", () => {
    const unknown = { pid: 420, name: "Window Server", bundleId: null, within: [], layer: 24 };
    expect(ownerAt(MENU_BAR, [MISA], null).owner).toEqual(unknown);
    expect(ownerAt(MENU_BAR, [MISA], 999).owner).toEqual(unknown);
  });

  it("is the window's own app everywhere else, without asking accessibility", () => {
    const window = { ...MENU_BAR, kCGWindowOwnerPID: MISA.pid, kCGWindowOwnerName: "Misa", kCGWindowLayer: 0 };
    expect(ownerAt(window, [MISA], HELPER.pid)).toEqual({ owner: { ...MISA, layer: 0 }, asked: [] });
    expect(ownerAt({ ...MENU_BAR, kCGWindowLayer: 2147483630 }, [MISA], MISA.pid)).toMatchObject({ owner: { bundleId: null }, asked: [] });
  });
});
