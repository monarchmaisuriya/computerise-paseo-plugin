import { z } from "zod";

export const desktopDisplaySchema = z.object({
  id: z.number().int().positive(), x: z.number().finite(), y: z.number().finite(),
  width: z.number().positive().finite(), height: z.number().positive().finite(), scale: z.number().positive().finite(),
});
export type DesktopDisplay = z.infer<typeof desktopDisplaySchema>;

function checked(displays: readonly DesktopDisplay[]): DesktopDisplay[] {
  const parsed = z.array(desktopDisplaySchema).min(1).max(64).parse(displays);
  if (new Set(parsed.map((display) => display.id)).size !== parsed.length) throw new Error("Duplicate display identities");
  return parsed;
}

export function layoutKey(displays: readonly DesktopDisplay[]): string {
  const all = checked(displays);
  return JSON.stringify({ primary: all[0].id, displays: all.sort((a, b) => a.id - b.id) });
}

export function selectDisplay(displays: readonly DesktopDisplay[], id?: number): DesktopDisplay {
  const all = checked(displays);
  if (id === undefined) return all[0];
  const display = all.find((candidate) => candidate.id === id);
  if (!display) throw new Error(`Display ${id} is not active; request a fresh display observation`);
  if (all.some((other) => other.id !== display.id && other.x < display.x + display.width && other.x + other.width > display.x && other.y < display.y + display.height && other.y + other.height > display.y)) throw new Error("Overlapping or mirrored display capture is not supported by rectangle capture");
  return display;
}

export function displayAt(displays: readonly DesktopDisplay[], point: { x: number; y: number }): DesktopDisplay {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error("Expected finite global display coordinates");
  const display = checked(displays).find((candidate) => point.x >= candidate.x && point.y >= candidate.y && point.x < candidate.x + candidate.width && point.y < candidate.y + candidate.height);
  if (!display) throw new Error(`Point (${point.x}, ${point.y}) is outside the active displays`);
  return display;
}
