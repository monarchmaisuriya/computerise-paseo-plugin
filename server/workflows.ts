import { recipeSchema, type Condition, type Recipe, type Scope, type Selector } from "../shared/workflows";
import type { BackgroundState, BackgroundWindow } from "./background";

export function matchingControls(state: BackgroundState, selector: Selector): number[] {
  return state.elements.flatMap((element, index) => !element.secure && Object.entries(selector).every(([key, value]) => Reflect.get(element, key) === value) ? [index + 1] : []);
}

export function findControl(state: BackgroundState, selector: Selector): number {
  const found = matchingControls(state, selector);
  if (found.length !== 1) throw new Error(`The selector matched ${found.length} controls; expected exactly one`);
  return found[0];
}

export function conditionMatches(state: BackgroundState, condition: Condition): boolean {
  const found = matchingControls(state, condition.selector);
  if (condition.state === "absent") return found.length === 0;
  if (found.length > 1) throw new Error(`The condition matched ${found.length} controls; narrow the selector`);
  if (found.length === 0) return false;
  const element = state.elements[found[0] - 1];
  return condition.state === "exists" || (condition.state === "enabled" && element.enabled === true) || (condition.state === "disabled" && element.enabled === false) || (condition.state === "value" && !element.truncated && element.value === condition.value);
}

export function scopeAllows(scope: Scope | undefined, window: Pick<BackgroundWindow, "pid" | "id" | "instance" | "bundleId">): boolean {
  return !scope || (window.bundleId !== null && scope.apps.includes(window.bundleId) && (!scope.windows || scope.windows.some((allowed) => allowed.pid === window.pid && allowed.id === window.id && allowed.instance === window.instance)));
}

export function renderRecipe(recipe: Recipe, parameters: Record<string, string>): Recipe {
  for (const key of recipe.parameters) if (!Object.hasOwn(parameters, key)) throw new Error(`Missing parameter ${key}`);
  for (const key of Object.keys(parameters)) if (!recipe.parameters.includes(key)) throw new Error(`Unknown parameter ${key}`);
  const render = (value: string) => value.replace(/\{\{([a-z][a-z0-9_]*)\}\}/g, (_match, key: string) => {
    if (!recipe.parameters.includes(key)) throw new Error(`Undeclared parameter ${key}`);
    if (parameters[key].length > 2000) throw new Error(`Parameter ${key} exceeds 2000 characters`);
    return parameters[key];
  });
  const steps = recipe.steps.map((step) => ({ ...step, selector: Object.fromEntries(Object.entries(step.selector).map(([key, value]) => [key, typeof value === "string" ? render(value) : value])), ...(step.text === undefined ? {} : { text: render(step.text) }), ...(step.condition ? { condition: { ...step.condition, selector: Object.fromEntries(Object.entries(step.condition.selector).map(([key, value]) => [key, typeof value === "string" ? render(value) : value])), ...(step.condition.value === undefined ? {} : { value: render(step.condition.value) }) } } : {}) }));
  return recipeSchema.parse({ ...recipe, steps });
}
