import type { PluginTheme, RpcOutput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { recipeSchema, workflowManageRpc } from "../shared/workflows";
import { errorText } from "./errors";
import { Button, inputStyle, row, Section, textStyles } from "./panel-ui";
import { useWindows, WindowInspector, windowKey, WindowPicker } from "./window-picker";

type Workflows = RpcOutput<typeof workflowManageRpc>;
type Recipe = Workflows["recipes"][number];

const EXAMPLE = { id: "example", title: "Example", parameters: [], steps: [{ kind: "verify", selector: { label: "Save" }, condition: { selector: { label: "Save" }, state: "exists" }, timeoutMs: 5000 }] };

type ToolsTabProps = { theme: PluginTheme; active: boolean; previewKey: string; workflows: Workflows | undefined; workflowsError: unknown; onChanged(): void; permissions: ReactNode };

export function ToolsTab({ theme, active, previewKey, workflows, workflowsError, onChanged, permissions }: ToolsTabProps) {
  const windows = useWindows(active);
  const [value, setValue] = useState<string | null>(null);
  const styles = textStyles(theme);
  const chosen = windows.data?.find((window) => windowKey(window) === value);
  return (
    <View style={{ gap: 24 }}>
      <Section theme={theme} title="Check a window">
        <Text style={styles.muted}>See which controls agents can use in a window before you let one work there.</Text>
        <WindowPicker theme={theme} label="Window to check" windows={windows.data} error={windows.error} value={value} onChange={setValue} empty="No readable windows on screen." />
        {chosen && <WindowInspector key={`${value}:${previewKey}`} theme={theme} window={chosen} />}
      </Section>
      <Recipes theme={theme} recipes={workflows?.recipes} loadError={workflowsError} onChanged={onChanged} />
      <Section theme={theme} title="Mac permissions">{permissions}</Section>
    </View>
  );
}

function Recipes({ theme, recipes, loadError, onChanged }: { theme: PluginTheme; recipes: Recipe[] | undefined; loadError: unknown; onChanged(): void }) {
  const manage = useRpc(workflowManageRpc);
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [deleted, setDeleted] = useState<Recipe | null>(null);
  const styles = textStyles(theme);
  const save = useMutation({ mutationFn: (recipe: Recipe) => { remove.reset(); return manage({ kind: "recipe-save", recipe }); }, onSuccess: (_result, recipe) => { setDeleted((last) => (last?.id === recipe.id ? null : last)); onChanged(); } });
  const remove = useMutation({ mutationFn: (recipe: Recipe) => { save.reset(); return manage({ kind: "recipe-delete", id: recipe.id }); }, onSuccess: (_result, recipe) => { setDeleted(recipe); onChanged(); } });
  const busy = save.isPending || remove.isPending;
  const edit = (recipe: object) => { save.reset(); setInvalid(null); setDraft(JSON.stringify(recipe, null, 2)); };
  const submit = () => {
    let recipe: Recipe;
    try { recipe = recipeSchema.parse(JSON.parse(draft ?? "")); } catch (error) { return setInvalid(errorText(error)); }
    setInvalid(null);
    save.mutate(recipe, { onSuccess: () => setDraft(null) });
  };
  const failure = save.error ?? remove.error;
  return (
    <Section theme={theme} title="Recipes">
      <Text style={styles.muted}>Saved steps an agent can run by name, under its own permissions.</Text>
      {recipes?.length === 0 && draft === null && <Text style={styles.muted}>No recipes yet.</Text>}
      {recipes?.map((recipe) => (
        <View key={recipe.id} style={[row, { justifyContent: "space-between" }]}>
          <Text style={[styles.text, { flexShrink: 1 }]}>{recipe.title} ({recipe.id}) · {recipe.steps.length} {recipe.steps.length === 1 ? "step" : "steps"}</Text>
          <View style={row}>
            <Button theme={theme} label="Edit" accessibilityLabel={`Edit ${recipe.title}`} disabled={busy || draft !== null} onPress={() => edit(recipe)} />
            <Button theme={theme} label="Delete" accessibilityLabel={`Delete ${recipe.title}`} disabled={busy} onPress={() => remove.mutate(recipe)} />
          </View>
        </View>
      ))}
      {deleted && (
        <View accessibilityLiveRegion="polite" style={row}>
          <Text style={styles.text}>Deleted {deleted.title}.</Text>
          <Button theme={theme} tone="quiet" label="Undo" accessibilityLabel={`Undo deleting ${deleted.title}`} disabled={busy} onPress={() => save.mutate(deleted)} />
        </View>
      )}
      {draft === null ? (
        <View style={row}><Button theme={theme} label="New recipe" onPress={() => edit(EXAMPLE)} /></View>
      ) : (
        <View style={{ gap: 8 }}>
          <Text style={styles.text}>Recipe as JSON</Text>
          <TextInput accessibilityLabel="Recipe as JSON" multiline value={draft} onChangeText={setDraft} style={[inputStyle(theme), { minHeight: 240 }]} />
          {invalid && <Text accessibilityLiveRegion="assertive" style={styles.danger}>{invalid}</Text>}
          <View style={row}>
            <Button theme={theme} tone="primary" label="Save recipe" disabled={busy} onPress={submit} />
            <Button theme={theme} label="Cancel" onPress={() => { setDraft(null); setInvalid(null); save.reset(); }} />
          </View>
        </View>
      )}
      {failure ? <Text accessibilityLiveRegion="assertive" style={styles.danger}>{errorText(failure)}</Text> : null}
      {loadError ? <Text style={styles.danger}>Recipes could not be read: {errorText(loadError)}</Text> : null}
    </Section>
  );
}
