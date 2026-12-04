import type { healthSchema } from "../shared/contracts";
import type { z } from "zod";

export function readiness(stopped: boolean, health: z.infer<typeof healthSchema> | undefined): { title: string; detail: string; tone: "muted" | "warning" | "danger" } {
  if (stopped) return { title: "Computer use stopped", detail: "All agents are paused. Resume only when you want desktop access again.", tone: "warning" };
  if (!health) return { title: "Checking permissions", detail: "Computer access is not verified yet.", tone: "muted" };
  if (health.engineError) return { title: "Computer engine unavailable", detail: health.engineError, tone: "danger" };
  if (health.accessibility !== "granted") return { title: "Accessibility permission needed", detail: "Grant Accessibility to the app running Paseo before agents can control this Mac.", tone: "warning" };
  if (health.screenRecording === "missing") return { title: "Screen Recording permission needed", detail: "Grant Screen Recording, then reopen the app running Paseo.", tone: "warning" };
  if (health.screenRecording !== "granted") return { title: "Screen Recording not checked", detail: "Check Screen Recording below before relying on screenshots.", tone: "warning" };
  return { title: "Ready for computer use", detail: "Permissions are available. Each agent's mode controls its access.", tone: "muted" };
}
