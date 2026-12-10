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

// Intersect a segment with every screen rectangle, then require continuous coverage of [0,1].
export function requireCoveredSegment(displays: readonly DesktopDisplay[], from: { x: number; y: number }, to: { x: number; y: number }): void {
  displayAt(displays, from);
  displayAt(displays, to);
  const intervals: [number, number][] = [];
  for (const display of checked(displays)) {
    let low = 0, high = 1;
    for (const [start, end, minimum, maximum] of [[from.x, to.x, display.x, display.x + display.width], [from.y, to.y, display.y, display.y + display.height]]) {
      const delta = end - start;
      if (delta === 0) {
        if (start < minimum || start >= maximum) { low = 1; high = 0; break; }
      } else {
        const a = (minimum - start) / delta, b = (maximum - start) / delta;
        low = Math.max(low, Math.min(a, b));
        high = Math.min(high, Math.max(a, b));
      }
    }
    if (low <= high) intervals.push([low, high]);
  }
  intervals.sort((a, b) => a[0] - b[0]);
  let covered = 0;
  for (const [start, end] of intervals) {
    if (start > covered) throw new Error("Drag segment crosses a gap between active displays");
    covered = Math.max(covered, end);
  }
  if (covered < 1) throw new Error("Drag segment crosses a gap between active displays");
}
