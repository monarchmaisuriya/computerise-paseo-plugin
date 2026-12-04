import { describe, expect, it } from "vitest";
import { conditionMatches, findControl, renderRecipe } from "./workflows";
import type { BackgroundState } from "./background";

const state = { elements: [{ role: "AXButton", label: "Save", value: "0", enabled: true, identifier: "save" }, { role: "AXButton", label: "Save", value: "1", enabled: false, identifier: "other" }] } as BackgroundState;
describe("semantic workflow operations", () => {
  it("finds exactly one control and refuses ambiguous labels", () => {
    expect(findControl(state, { label: "Save", enabled: true })).toBe(1);
    expect(() => findControl(state, { label: "Save" })).toThrow("matched 2");
    expect(() => findControl(state, { label: "Missing" })).toThrow("matched 0");
  });
  it("tests values and absence without actions", () => {
    expect(conditionMatches(state, { selector: { identifier: "save" }, state: "value", value: "0" })).toBe(true);
    expect(conditionMatches(state, { selector: { label: "Missing" }, state: "absent" })).toBe(true);
    expect(conditionMatches(state, { selector: { identifier: "save" }, state: "disabled" })).toBe(false);
  });
  it("renders parameterized steps as data and refuses missing parameters", () => {
    const recipe = { id: "fill", title: "Fill", parameters: ["name"], steps: [{ kind: "act" as const, selector: { label: "Name" }, action: "set_value" as const, text: "{{name}}", timeoutMs: 5000 }] };
    expect(renderRecipe(recipe, { name: "Ada" }).steps[0].text).toBe("Ada");
    expect(() => renderRecipe(recipe, {})).toThrow("Missing parameter name");
  });
});
