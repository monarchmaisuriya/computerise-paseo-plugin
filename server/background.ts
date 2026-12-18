import { z } from "zod";
import { workflowActionSchema } from "../shared/workflows";

export const backgroundWindowSchema = z.object({ id: z.number().int().positive(), pid: z.number().int().positive(), instance: z.string().min(1), name: z.string(), bundleId: z.string().nullable(), within: z.array(z.string()), title: z.string(), x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive(), onScreen: z.boolean().optional() });
export const windowOperationSchema = z.enum(["restore", "minimize", "focus"]);
export type WindowOperation = z.infer<typeof windowOperationSchema>;
export const windowOperationResultSchema = z.object({ accepted: z.literal(true), verified: z.boolean() });
export const backgroundElementSchema = z.object({ role: z.string().nullable(), label: z.string().nullable(), identifier: z.string().nullable().default(null), enabled: z.boolean().nullable().default(null), expanded: z.boolean().nullable().default(null), value: z.string().nullable(), fingerprint: z.string().nullable().default(null), truncated: z.boolean(), selection: z.string().nullable(), frame: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(), orientation: z.string().nullable().default(null), secure: z.boolean(), writable: z.boolean(), focusable: z.boolean().default(false), actions: z.array(z.string()) });
export const backgroundStateSchema = z.object({ window: backgroundWindowSchema, elements: z.array(backgroundElementSchema).max(2000), cut: z.boolean(), offset: z.number().int().nonnegative().default(0), includeMenus: z.boolean().default(false), woke: z.boolean().default(false), wokeWith: z.string().nullable().default(null) });
export const backgroundResultSchema = z.object({ accepted: z.literal(true), foregroundChanged: z.boolean(), pointerChanged: z.boolean() });
export const backgroundActionSchema = workflowActionSchema;
export type BackgroundWindow = z.infer<typeof backgroundWindowSchema>;
export const offscreenAppSchema = z.object({ pid: z.number().int().positive(), name: z.string(), bundleId: z.string().nullable(), within: z.array(z.string()), hidden: z.boolean() });
export type OffscreenApp = z.infer<typeof offscreenAppSchema>;
export type BackgroundState = z.infer<typeof backgroundStateSchema>;
export type BackgroundAction = z.infer<typeof backgroundActionSchema>;

// Below this many controls that take an action or input, a whole-window read most likely means the app
// draws its own interface, so the agent is told how to see it instead.
const SPARSE_CONTROLS = 3;

function isControl(element: BackgroundElement): boolean {
  return !element.secure && (element.actions.length > 0 || element.writable);
}

function shownText(element: BackgroundElement): string | null {
  if (element.secure || element.role !== "AXStaticText") return null;
  const text = (element.value ?? element.label ?? "").trim();
  return text ? text : null;
}

function summary(state: BackgroundState): string {
  const controls = state.elements.filter(isControl).length;
  const texts = state.elements.filter((element) => shownText(element) !== null).length;
  const line = `${controls} controls take an action or input; ${texts} text lines.`;
  if (state.cut || state.offset > 0 || controls >= SPARSE_CONTROLS) return line;
  return `${line} Few controls are exposed, so this app may draw its own interface: use wake_web_content for Chromium or Electron apps, or preview_window with ocr: true to see it.`;
}

export function describeBackground(state: BackgroundState): string {
  const lines = state.elements.map((element, index) => `${index + 1}. ${element.role ?? "unknown"}${element.secure ? " [secure: unavailable]" : `${element.label ? ` ${JSON.stringify(element.label)}` : ""}${element.value === null ? "" : ` value=${JSON.stringify(element.value)}`}${element.truncated ? element.fingerprint ? " [value preview shortened; use text ranges]" : " [truncated: editing unavailable]" : element.writable ? " [editable]" : ""}${element.enabled === false ? " [disabled]" : ""}${element.focusable ? " [focusable]" : ""}${element.actions.length ? ` actions=${element.actions.join(",")}` : ""}`}`);
  return [`Window ${state.window.id} of ${state.window.name} (pid ${state.window.pid})${state.cut ? "; truncated" : ""}: ${summary(state)}`, ...lines].join("\n");
}

type BackgroundElement = BackgroundState["elements"][number];

const NEW_TEXTS_SHOWN = 10;
const NEW_TEXT_CHARS = 120;

// Text that appeared in the window after an action (a "Saved" note, an error banner), found by comparing
// whole-window reads. Null when either read is partial, because a line outside a partial read is not new.
export function newTexts(before: BackgroundState, after: BackgroundState): string | null {
  if (before.cut || before.offset > 0 || after.cut || after.offset > 0) return null;
  const seen = new Set(before.elements.map(shownText));
  const added = [...new Set(after.elements.map(shownText).filter((text): text is string => text !== null && !seen.has(text)))];
  if (added.length === 0) return "No new text appeared in the window.";
  const shown = added.slice(0, NEW_TEXTS_SHOWN).map((text) => JSON.stringify(text.length > NEW_TEXT_CHARS ? `${text.slice(0, NEW_TEXT_CHARS)}...` : text));
  return `New text in the window: ${shown.join(", ")}${added.length > NEW_TEXTS_SHOWN ? ` and ${added.length - NEW_TEXTS_SHOWN} more` : ""}.`;
}

// What an action changed on the control it acted on: the same control (role, identifier, label) found
// again in the read after it, compared field by field. Null when no such control is found again.
export function controlChanges(before: BackgroundElement, after: BackgroundState): string {
  const same = after.elements.filter((element) => element.role === before.role && element.identifier === before.identifier && element.label === before.label);
  if (same.length === 0) return after.cut || after.offset > 0 ? "The acted control was not found again in the partial read after the action; read_window to check it." : "The acted control is no longer in the window.";
  if (same.length > 1) return "The acted control cannot be told apart from similar controls after the action.";
  const now = same[0];
  const changed = (["value", "enabled", "expanded", "selection"] as const).filter((field) => before[field] !== now[field]).map((field) => `${field} ${JSON.stringify(before[field])} -> ${JSON.stringify(now[field])}`);
  return changed.length ? `Changed on the acted control: ${changed.join("; ")}.` : "No change on the acted control (value, enabled, expanded, selection).";
}
