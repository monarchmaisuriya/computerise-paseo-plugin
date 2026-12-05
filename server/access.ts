import { z } from "zod";
import { recipeSchema, scopeSchema, type Recipe, type Scope } from "../shared/workflows";
import { readJsonFile, writeJsonFile } from "./json-file";

const stateSchema = z.object({ scopes: z.record(z.string(), scopeSchema), paused: z.array(z.string()), recipes: z.array(recipeSchema).max(50) });
type State = z.infer<typeof stateSchema>;

export class WorkflowStore {
  private writes: Promise<void> = Promise.resolve();
  private readonly denied = new Set<string>();
  private readonly revisions = new Map<string, number>();
  private readonly requestedScopes = new Map<string, Scope | null>();
  private readonly requestedPaused = new Map<string, boolean>();
  private invalid: boolean;
  private constructor(private readonly path: string, private state: State, readonly problem: string | null, private readonly write = writeJsonFile) { this.invalid = problem !== null; }

  static async open(path: string, write = writeJsonFile): Promise<WorkflowStore> {
    const result = await readJsonFile(path, stateSchema, { scopes: {}, paused: [], recipes: [] });
    return new WorkflowStore(path, result.value, result.problem, write);
  }

  scope(agentId: string): Scope | undefined { return this.invalid || this.denied.has(agentId) ? { apps: [] } : this.state.scopes[agentId]; }
  paused(agentId: string): boolean { return this.state.paused.includes(agentId) || (this.denied.has(agentId) && this.requestedPaused.get(agentId) === true); }
  snapshot(): State { return stateSchema.parse(this.state); }
  recipe(id: string): Recipe { const recipe = this.state.recipes.find((recipe) => recipe.id === id); if (!recipe) throw new Error(`No saved recipe ${id}`); return recipeSchema.parse(recipe); }

  setScope(agentId: string, scope: Scope | null): Promise<void> {
    this.requestedScopes.set(agentId, scope);
    const revision = this.restrictPending(agentId);
    return this.save((state) => { const scopes = { ...state.scopes }; if (scope === null) delete scopes[agentId]; else scopes[agentId] = scopeSchema.parse(scope); return { ...state, scopes }; }).then(() => { if (this.revisions.get(agentId) === revision) this.denied.delete(agentId); });
  }
  setPaused(agentId: string, paused: boolean): Promise<void> {
    this.requestedPaused.set(agentId, paused);
    const revision = this.restrictPending(agentId);
    return this.save((state) => ({ ...state, paused: paused ? [...new Set([...state.paused, agentId])] : state.paused.filter((id) => id !== agentId) })).then(() => { if (this.revisions.get(agentId) === revision) this.denied.delete(agentId); });
  }
  private restrictPending(agentId: string): number { const revision = (this.revisions.get(agentId) ?? 0) + 1; this.revisions.set(agentId, revision); this.denied.add(agentId); return revision; }
  saveRecipe(recipe: Recipe): Promise<void> { const parsed = recipeSchema.parse(recipe); return this.save((state) => ({ ...state, recipes: [...state.recipes.filter((recipe) => recipe.id !== parsed.id), parsed] })); }
  deleteRecipe(id: string): Promise<void> { return this.save((state) => ({ ...state, recipes: state.recipes.filter((recipe) => recipe.id !== id) })); }

  private save(change: (state: State) => State): Promise<void> {
    if (this.invalid) return Promise.reject(new Error("Workflow permissions are unreadable; desktop access is denied. Restore a valid workflows.json backup before reloading the plugin"));
    const write = this.writes.then(async () => {
      const next = stateSchema.parse(change(this.state));
      for (const agentId of this.denied) {
        if (this.requestedScopes.has(agentId)) { const scope = this.requestedScopes.get(agentId); if (scope) next.scopes[agentId] = scope; else delete next.scopes[agentId]; }
        if (this.requestedPaused.has(agentId)) { next.paused = next.paused.filter((id) => id !== agentId); if (this.requestedPaused.get(agentId)) next.paused.push(agentId); }
      }
      await this.write(this.path, next);
      this.state = next;
    });
    this.writes = write.catch(() => undefined);
    return write;
  }
}
