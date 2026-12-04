import { z } from "zod";

export const backgroundWindowSchema = z.object({ id: z.number().int().positive(), pid: z.number().int().positive(), instance: z.string().min(1), name: z.string(), bundleId: z.string().nullable(), within: z.array(z.string()), title: z.string(), x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive() });
export const backgroundElementSchema = z.object({ role: z.string().nullable(), label: z.string().nullable(), value: z.string().nullable(), truncated: z.boolean(), selection: z.string().nullable(), frame: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(), secure: z.boolean(), writable: z.boolean(), actions: z.array(z.string()) });
export const backgroundStateSchema = z.object({ window: backgroundWindowSchema, elements: z.array(backgroundElementSchema).max(200), cut: z.boolean() });
export const backgroundResultSchema = z.object({ accepted: z.literal(true), foregroundChanged: z.boolean(), pointerChanged: z.boolean() });
export const backgroundActionSchema = z.enum(["press", "set_value", "insert_text", "scroll_up", "scroll_down", "scroll_left", "scroll_right"]);
export type BackgroundWindow = z.infer<typeof backgroundWindowSchema>;
export type BackgroundState = z.infer<typeof backgroundStateSchema>;
export type BackgroundAction = z.infer<typeof backgroundActionSchema>;

export function describeBackground(state: BackgroundState): string {
  const lines = state.elements.map((element, index) => `${index + 1}. ${element.role ?? "unknown"}${element.secure ? " [secure: unavailable]" : `${element.label ? ` ${JSON.stringify(element.label)}` : ""}${element.value === null ? "" : ` value=${JSON.stringify(element.value)}`}${element.truncated ? " [truncated: text editing unavailable]" : element.writable ? " [editable]" : ""}${element.actions.length ? ` actions=${element.actions.join(",")}` : ""}`}`);
  return [`Window ${state.window.id} of ${state.window.name} (pid ${state.window.pid})${state.cut ? "; truncated" : ""}:`, ...lines].join("\n");
}
