import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const selectorSchema = z.object({ role: z.string().min(1).max(100).optional(), label: z.string().max(2000).optional(), identifier: z.string().max(500).optional(), value: z.string().max(2000).optional(), enabled: z.boolean().optional() }).refine((value) => Object.keys(value).length > 0, "Give at least one control property");
export const conditionSchema = z.object({ selector: selectorSchema, state: z.enum(["exists", "absent", "enabled", "disabled", "value"]), value: z.string().max(2000).optional() }).refine((value) => value.state !== "value" || value.value !== undefined, "A value condition needs value");
export const workflowActionSchema = z.enum(["press", "set_value", "insert_text", "scroll_up", "scroll_down", "scroll_left", "scroll_right", "show_menu", "confirm", "select", "expand", "collapse", "increment", "decrement", "select_text", "replace_range", "scroll_to_visible", "cancel", "pick", "focus"]);
export const scopeSchema = z.object({ apps: z.array(z.string().min(1).max(200)).max(100), windows: z.array(z.object({ pid: z.number().int().positive(), id: z.number().int().positive(), instance: z.string().min(1) })).max(100).optional() });
export const recipeStepSchema = z.object({ kind: z.enum(["act", "wait", "verify"]), selector: selectorSchema, action: workflowActionSchema.optional(), text: z.string().max(2000).optional(), condition: conditionSchema.optional(), timeoutMs: z.number().int().min(100).max(30000).default(5000) }).superRefine((step, context) => {
  if (step.kind === "act" && !step.action) context.addIssue({ code: "custom", message: "An action step needs action" });
  if (step.kind !== "act" && !step.condition) context.addIssue({ code: "custom", message: "Wait and verify steps need condition" });
  if (step.kind === "act" && ["select_text", "replace_range"].includes(step.action ?? "")) context.addIssue({ code: "custom", message: "Range actions require an interactive range and are not supported in recipes" });
});
export const recipeSchema = z.object({ id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/), title: z.string().min(1).max(120), parameters: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,40}$/)).max(20), steps: z.array(recipeStepSchema).min(1).max(20) });
export type Selector = z.infer<typeof selectorSchema>;
export type Condition = z.infer<typeof conditionSchema>;
export type Scope = z.infer<typeof scopeSchema>;
export type Recipe = z.infer<typeof recipeSchema>;

export const workflowManageRpc = defineRpc({ name: "computer.workflows.manage", input: z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("status") }),
  z.object({ kind: z.literal("scope"), agentId: z.string().min(1), scope: scopeSchema.nullable() }),
  z.object({ kind: z.literal("pause"), agentId: z.string().min(1), paused: z.boolean() }),
  z.object({ kind: z.literal("recipe-save"), recipe: recipeSchema }),
  z.object({ kind: z.literal("recipe-delete"), id: z.string().min(1) }),
]), output: z.object({ scopes: z.record(z.string(), scopeSchema), paused: z.array(z.string()), recipes: z.array(recipeSchema), holder: z.string().nullable(), queue: z.array(z.string()) }) });
export const inspectWindowRpc = defineRpc({ name: "computer.window.inspect", input: z.object({ pid: z.number().int().positive(), id: z.number().int().positive(), preview: z.boolean().default(false) }), output: z.object({ name: z.string(), title: z.string(), controls: z.number().nonnegative(), capabilities: z.array(z.string()), jpegBase64: z.string().optional(), width: z.number().optional(), height: z.number().optional() }) });
export const listWindowsRpc = defineRpc({ name: "computer.windows.list", input: z.object({}), output: z.array(z.object({ pid: z.number().int().positive(), id: z.number().int().positive(), name: z.string(), title: z.string(), bundleId: z.string().nullable(), instance: z.string(), controllable: z.boolean() })) });
