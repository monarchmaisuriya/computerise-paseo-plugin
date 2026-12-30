import type { Activity, healthSchema, PermissionAction } from "../shared/contracts";
import type { Scope } from "../shared/workflows";
import type { z } from "zod";

type Health = z.infer<typeof healthSchema>;
export type WindowName = { pid: number; id: number; name: string; title: string };

export function readiness(stopped: boolean, health: Health | undefined): { title: string; detail: string | null; tone: "muted" | "warning" | "danger" } {
  if (stopped) return { title: "Stopped", detail: "No agent can use this Mac until you resume.", tone: "warning" };
  if (!health) return { title: "Checking permissions", detail: null, tone: "muted" };
  if (health.engineError) return { title: "Computer engine unavailable", detail: health.engineError, tone: "danger" };
  if (health.accessibility !== "granted") return { title: "Accessibility permission needed", detail: "Agents cannot control this Mac until you allow Paseo.", tone: "warning" };
  if (health.screenRecording === "missing") return { title: "Screen Recording permission needed", detail: "Allow Paseo, then reopen it.", tone: "warning" };
  return { title: "Ready", detail: health.screenRecording === "granted" ? null : "Screen Recording is checked at the first screenshot.", tone: "muted" };
}

export function permissionFixes(health: Health | undefined): PermissionAction[] {
  if (!health) return [];
  return [
    ...(health.accessibility === "missing" ? (["ask-macos-for-accessibility", "open-accessibility-settings"] as const) : []),
    ...(health.screenRecording !== "granted" ? (["check-screen-recording", "open-screen-recording-settings"] as const) : []),
  ];
}

export function windowLabels(windows: readonly WindowName[]): string[] {
  const names = windows.map(({ name, title }) => `${name}: ${title || "untitled window"}`);
  return names.map((name, index) => (names.indexOf(name) === names.lastIndexOf(name) ? name : `${name} (window ${windows[index].id})`));
}

export function limitText(scope: Scope | undefined, windows: readonly (WindowName & { bundleId: string | null; instance: string })[] | undefined): string | null {
  if (!scope) return null;
  if (scope.apps.length === 0) return "No windows allowed";
  const apps = scope.apps.map((id) => windows?.find(({ bundleId }) => bundleId === id)?.name ?? id).join(", ");
  if (!scope.windows) return `Only ${apps}`;
  if (!windows) return `Only one window of ${apps}`;
  const labels = windowLabels(windows);
  const open = scope.windows.flatMap((allowed) => labels.filter((_label, index) => windows[index].pid === allowed.pid && windows[index].id === allowed.id && windows[index].instance === allowed.instance));
  return open.length ? `Only ${open.join(", ")}` : `Only a window of ${apps} that is closed or not on screen`;
}

// The server records a window action twice: what it did, then that the call ended. Newest comes first.
// An app without a bundle ID is recorded as "null" in the first and null in the second.
export function activityRows(recent: readonly Activity[]): (Activity & { text: string; failed: boolean })[] {
  const describes = (entry: Activity | undefined, done: Activity) => entry !== undefined && done.outcome === "ok" && entry.tool === done.tool && entry.agentId === done.agentId && entry.target?.startsWith(`${done.target}:window:`) === true;
  return recent.filter((entry, index) => !describes(recent[index + 1], entry)).map((entry) => {
    const failed = /^(refused|error)/.test(entry.outcome);
    const tool = `${entry.tool.replaceAll("_", " ")}${entry.chars === undefined || failed ? "" : ` (${entry.chars} characters)`}`;
    const text = failed ? `${tool}: ${entry.outcome}` : entry.outcome === "ok" ? tool : entry.outcome;
    return { ...entry, text, failed };
  });
}

// macOS names a control's actions like AXShowMenu.
export function capabilityText(capabilities: readonly string[]): string {
  return [...new Set(capabilities.map((name) => (name.startsWith("AX") ? name.slice(2).replace(/(?<=[a-z])(?=[A-Z])/g, " ").toLowerCase() : name)))].join(", ");
}
