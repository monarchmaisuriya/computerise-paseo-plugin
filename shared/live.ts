import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// Marks an agent as the live agent in its Paseo metadata. It limits the agent to the three window tools.
export const LIVE_METADATA_KEY = "computerise.live";

const instructionSchema = z.string().trim().min(1, "Type an instruction first").max(2_000, "An instruction can have at most 2,000 characters");

export const liveSessionSchema = z.object({
  agentId: z.string(),
  // Null when the window is closed or its app restarted.
  window: z.object({ name: z.string(), title: z.string() }).nullable(),
  // held: a message may not have been delivered, so the agent's actions stay cancelled.
  state: z.enum(["idle", "working", "held"]),
  reply: z.string().nullable(),
  problem: z.string().nullable(),
});
export type LiveSession = z.infer<typeof liveSessionSchema>;

const output = z.object({
  session: liveSessionSchema.nullable(),
  // A start or message that is taking longer than Paseo waits for an answer.
  pending: z.enum(["starting", "sending"]).nullable(),
  // Why the last such start or message failed.
  failure: z.string().nullable(),
});
export type LiveStatus = z.infer<typeof output>;

export const liveStatusRpc = defineRpc({ name: "computer.live.status", input: z.object({}), output });
export const liveStartRpc = defineRpc({ name: "computer.live.start", input: z.object({ pid: z.number().int().positive(), id: z.number().int().positive(), instruction: instructionSchema }), output });
export const liveSendRpc = defineRpc({ name: "computer.live.send", input: z.object({ agentId: z.string().min(1), instruction: instructionSchema }), output });
export const liveEndRpc = defineRpc({ name: "computer.live.end", input: z.object({ agentId: z.string().min(1) }), output });
