import type { ScreenWindow, UiSnapshot, WindowOwner } from "./engine";
import type { DesktopDisplay } from "./displays";
import type { Engine } from "./mcp";
import type { BackgroundState, BackgroundWindow, OffscreenApp } from "./background";

export const TEXTEDIT = { name: "TextEdit", bundleId: "com.apple.TextEdit", pid: 42, within: [] as string[] };
export const NOTES = { name: "Notes", bundleId: "com.apple.Notes", pid: 43, within: [] as string[] };
export const PASEO = { name: "Paseo", bundleId: "sh.paseo.desktop", pid: 44, within: [] as string[] };
export const ONE_PASSWORD = { name: "1Password", bundleId: "com.1password.1password", pid: 45, within: [] as string[] };
// Passwords' menu-bar helper, a separate app inside the Passwords bundle.
export const PASSWORDS_HELPER = { name: "PasswordsMenuBarExtra", bundleId: "com.apple.Passwords.MenuBarExtra", pid: 46, within: ["com.apple.Passwords"] };

export function owner(app: { name: string; bundleId: string; pid: number; within: string[] }): WindowOwner {
  return { ...app, layer: 0 };
}

// Every Engine method records its call; status, windowAt, and activate read and change a small
// model of the screen that tests can edit while a call waits for approval.
export function fakeEngine() {
  const screen = {
    trusted: true,
    displays: undefined as DesktopDisplay[] | undefined,
    cursor: { x: 500, y: 500 },
    front: TEXTEDIT as { name: string; bundleId: string | null; pid: number; within: string[] } | null,
    under: owner(TEXTEDIT) as WindowOwner | null,
    activateBringsForward: true,
    screenRecording: "unknown" as "unknown" | "granted" | "missing",
    statusError: null as string | null,
    elements: [{ role: "AXTextArea", label: null, value: "hello", frame: [10, 20, 300, 400] }] as UiSnapshot["elements"],
    windows: [] as ScreenWindow[],
    backgroundWindows: [{ id: 7, ...TEXTEDIT, instance: "test-launch-1", title: "Document", x: 10, y: 20, width: 300, height: 400 }] as BackgroundWindow[],
    offscreenApps: [] as OffscreenApp[],
  };
  const calls: { method: string; args: unknown[] }[] = [];
  const record = (method: string) => async (...args: unknown[]) => void calls.push({ method, args });
  const engine: Engine = {
    backgroundWindows: async () => screen.backgroundWindows,
    manageWindow: async (...args) => { calls.push({ method: "manageWindow", args }); return { accepted: true, verified: true }; },
    offscreenApps: async () => screen.offscreenApps,
    backgroundRead: async (window): Promise<BackgroundState> => ({ window, elements: screen.elements.map((element) => ({ ...element, identifier: null, enabled: true, expanded: null, fingerprint: null, truncated: false, selection: null, orientation: null, secure: false, writable: true, focusable: true, actions: ["AXPress"] })), cut: false, offset: 0, includeMenus: false, woke: false, wokeWith: null }),
    backgroundAct: async (...args) => { calls.push({ method: "backgroundAct", args }); return { accepted: true, foregroundChanged: false, pointerChanged: false }; },
    backgroundClick: async (...args) => { calls.push({ method: "backgroundClick", args }); return { accepted: true, foregroundChanged: false, pointerChanged: false }; },
    backgroundGesture: async (...args) => { calls.push({ method: "backgroundGesture", args }); return { accepted: true, foregroundChanged: false, pointerChanged: false }; },
    backgroundKeys: async (...args) => { calls.push({ method: "backgroundKeys", args }); return { accepted: true, foregroundChanged: false, pointerChanged: false }; },
    backgroundCapture: async () => ({ jpeg: Buffer.from("jpeg"), width: 300, height: 400 }),
    humanActivity: async () => ({ pid: 99, idleSeconds: 10, anySeconds: 10 }),
    backgroundText: async () => ({ text: "hello", fingerprint: null }),
    recognizeCapture: async () => ({ cut: false, observations: [] }),
    status: async () => {
      calls.push({ method: "status", args: [] });
      if (screen.statusError) throw new Error(screen.statusError);
      return { trusted: screen.trusted, cursor: screen.cursor, front: screen.front, display: { width: 1512, height: 982, scale: 2 }, ...(screen.displays ? { displays: screen.displays } : {}) };
    },
    windowAt: async (point) => {
      calls.push({ method: "windowAt", args: [point] });
      return screen.under;
    },
    activate: async (bundleId) => {
      calls.push({ method: "activate", args: [bundleId] });
      const app = [TEXTEDIT, NOTES].find((candidate) => candidate.bundleId === bundleId);
      if (app && screen.activateBringsForward) screen.front = app;
      return { running: app !== undefined, activated: app !== undefined };
    },
    resolveApp: async (name) => {
      calls.push({ method: "resolveApp", args: [name] });
      const app = [TEXTEDIT, NOTES, PASEO, PASSWORDS_HELPER].find((candidate) => candidate.name === name);
      return app ? { bundleId: app.bundleId, path: `/Applications/${name}.app`, within: app.within } : null;
    },
    click: record("click"),
    move: record("move"),
    drag: record("drag"),
    scroll: record("scroll"),
    type: record("type"),
    key: record("key"),
    openApp: async (app) => void calls.push({ method: "openApp", args: [app.bundleId, app.path] }),
    onScreenWindows: async () => {
      calls.push({ method: "onScreenWindows", args: [] });
      return screen.windows;
    },
    screenshot: async (onlyPid = null, hide = [], displayId) => {
      calls.push({ method: "screenshot", args: displayId === undefined ? [onlyPid, hide] : [onlyPid, hide, displayId] });
      return { jpeg: Buffer.from("jpeg"), width: 1512, height: 982 };
    },
    zoom: async (region, onlyPid = null, hide = [], displayId) => {
      calls.push({ method: "zoom", args: displayId === undefined ? [region, onlyPid, hide] : [region, onlyPid, hide, displayId] });
      return { jpeg: Buffer.from("zoomed"), width: 200, height: 200 };
    },
    screenRecording: () => screen.screenRecording,
    openPrivacySettings: record("openPrivacySettings"),
    promptAccessibility: async () => {
      calls.push({ method: "promptAccessibility", args: [] });
      return screen.trusted;
    },
    // A probe capture succeeds unless the test says Screen Recording is missing.
    checkScreenRecording: async () => {
      calls.push({ method: "checkScreenRecording", args: [] });
      if (screen.screenRecording === "unknown") screen.screenRecording = "granted";
      return screen.screenRecording;
    },
    interrupt: () => void calls.push({ method: "interrupt", args: [] }),
    uiSnapshot: async (pid, max) => {
      calls.push({ method: "uiSnapshot", args: [pid, max] });
      return { elements: screen.elements, cut: false };
    },
  };
  return { engine, screen, calls, effects: () => calls.filter((call) => !["status", "windowAt", "resolveApp", "interrupt", "onScreenWindows"].includes(call.method)) };
}
