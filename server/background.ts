import { z } from "zod";
import { workflowActionSchema } from "../shared/workflows";

export const backgroundWindowSchema = z.object({ id: z.number().int().positive(), pid: z.number().int().positive(), instance: z.string().min(1), name: z.string(), bundleId: z.string().nullable(), within: z.array(z.string()), title: z.string(), x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive(), onScreen: z.boolean().optional() });
export const windowOperationSchema = z.enum(["restore", "minimize", "focus"]);
export type WindowOperation = z.infer<typeof windowOperationSchema>;
export const windowOperationResultSchema = z.object({ accepted: z.literal(true), verified: z.boolean() });
export const backgroundElementSchema = z.object({ role: z.string().nullable(), label: z.string().nullable(), identifier: z.string().nullable().default(null), enabled: z.boolean().nullable().default(null), expanded: z.boolean().nullable().default(null), value: z.string().nullable(), fingerprint: z.string().nullable().default(null), truncated: z.boolean(), selection: z.string().nullable(), frame: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(), orientation: z.string().nullable().default(null), secure: z.boolean(), writable: z.boolean(), actions: z.array(z.string()) });
export const backgroundStateSchema = z.object({ window: backgroundWindowSchema, elements: z.array(backgroundElementSchema).max(2000), cut: z.boolean(), offset: z.number().int().nonnegative().default(0), includeMenus: z.boolean().default(false), woke: z.boolean().default(false) });
export const backgroundResultSchema = z.object({ accepted: z.literal(true), foregroundChanged: z.boolean(), pointerChanged: z.boolean() });
export const backgroundActionSchema = workflowActionSchema;
export type BackgroundWindow = z.infer<typeof backgroundWindowSchema>;
export const offscreenAppSchema = z.object({ pid: z.number().int().positive(), name: z.string(), bundleId: z.string().nullable(), within: z.array(z.string()), hidden: z.boolean() });
export type OffscreenApp = z.infer<typeof offscreenAppSchema>;
export type BackgroundState = z.infer<typeof backgroundStateSchema>;
export type BackgroundAction = z.infer<typeof backgroundActionSchema>;

export function describeBackground(state: BackgroundState): string {
  const lines = state.elements.map((element, index) => `${index + 1}. ${element.role ?? "unknown"}${element.secure ? " [secure: unavailable]" : `${element.label ? ` ${JSON.stringify(element.label)}` : ""}${element.value === null ? "" : ` value=${JSON.stringify(element.value)}`}${element.truncated ? element.fingerprint ? " [value preview shortened; use text ranges]" : " [truncated: editing unavailable]" : element.writable ? " [editable]" : ""}${element.enabled === false ? " [disabled]" : ""}${element.actions.length ? ` actions=${element.actions.join(",")}` : ""}`}`);
  return [`Window ${state.window.id} of ${state.window.name} (pid ${state.window.pid})${state.cut ? "; truncated" : ""}:`, ...lines].join("\n");
}
