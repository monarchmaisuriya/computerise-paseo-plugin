import { type PluginSurfaceProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text } from "react-native";
import { computerSettings, type Settings, toolPolicyRpc } from "../shared/contracts";
import { MODE_DESCRIPTIONS, MODE_LABELS } from "../shared/modes";
import { parseBundleIds, parseTimeout } from "./settings-draft";
import { toolPolicyLines } from "./tool-policy";

export function ComputerSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(computerSettings);
  const toolPolicy = useRpc(toolPolicyRpc);
  const policy = useQuery({ queryKey: ["computerise-tool-policy"], queryFn: () => toolPolicy({}) });
  const [timeout, setTimeoutDraft] = useState<string>();
  const [port, setPort] = useState<string>();
  const [noInput, setNoInput] = useState<string>();
  const [noView, setNoView] = useState<string>();
  const [inputError, setInputError] = useState<string | null>(null);
  if (settings.status !== "ready") return <Text style={{ color: theme.colors.foregroundMuted, padding: 16 }}>{settings.status === "loading" ? "Loading settings" : settings.error}</Text>;
  const save = (values: Settings) => void settings.save(values, settings.revision);
  const saveDrafts = () => {
    try {
      const next = {
        ...settings.values,
        approvalTimeoutSeconds: timeout === undefined ? settings.values.approvalTimeoutSeconds : parseTimeout(timeout),
        mcpPort: port === undefined ? settings.values.mcpPort : Number(port.trim()),
        extraNoInput: noInput === undefined ? settings.values.extraNoInput : parseBundleIds(noInput),
        extraNoView: noView === undefined ? settings.values.extraNoView : parseBundleIds(noView),
      };
      const parsed = computerSettings.schema.safeParse(next);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Settings are not valid");
      setInputError(null);
      void settings.save(parsed.data, settings.revision).then((saved) => {
        if (saved) {
          setTimeoutDraft(undefined);
          setPort(undefined);
          setNoInput(undefined);
          setNoView(undefined);
        }
      });
    } catch (error) {
      setInputError(error instanceof Error ? error.message : String(error));
    }
  };
  const hasDraft = timeout !== undefined || port !== undefined || noInput !== undefined || noView !== undefined;
  return (
    <>
      <SettingsSection title="Approvals">
        <SettingsCard>
          <Text style={{ color: theme.colors.foreground, padding: 12 }}>Set permissions per agent in the Computer panel, or for the workspace from its Computer header button.</Text>
          <Text style={{ color: theme.colors.statusWarning, padding: 12 }}>{MODE_LABELS.bypass}: {MODE_DESCRIPTIONS.bypass}</Text>
          {toolPolicyLines(policy.data?.blocked ?? []).map((line) => <Text key={line} style={{ color: theme.colors.foregroundMuted, padding: 12 }}>{line}</Text>)}
          <SettingsInput label="Wait for an answer (seconds)" hint="From 5 to 1800 (30 minutes). Default 60. An unanswered action does nothing. Codex chats, and chats created before v0.7.0, stop waiting after 55." initialValue={String(settings.values.approvalTimeoutSeconds)} disabled={settings.saving} onChangeText={setTimeoutDraft} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Privacy">
        <SettingsCard>
          <SettingsSwitch
            label="Show agents only the front app"
            hint="Screenshots and zooms show only the windows of the app in front; the rest of the screen is black. Off shows the whole main display."
            value={settings.values.screenshotScope === "front-app"}
            disabled={settings.saving || hasDraft}
            onValueChange={(on) => save({ ...settings.values, screenshotScope: on ? "front-app" : "display" })}
          />
          {hasDraft && <Text style={{ color: theme.colors.foregroundMuted, padding: 12 }}>Save your edits below before changing screenshot privacy.</Text>}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Background clicks">
        <SettingsCard>
          <SettingsSwitch
            label="Let agents click background windows"
            hint="click_window clicks a point in a window you are not using, without moving your pointer or changing the front app. It relies on an undocumented macOS call; off refuses every background click outside Bypass. Agents in Bypass can always use it."
            value={settings.values.backgroundClicks}
            disabled={settings.saving || hasDraft}
            onValueChange={(on) => save({ ...settings.values, backgroundClicks: on })}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Background gestures">
        <SettingsCard>
          <SettingsSwitch
            label="Let agents scroll, hover and drag in background windows"
            hint="scroll_window, hover_window and drag_window act in a window you are not using, without moving your pointer or changing the front app. They rely on the same undocumented macOS calls as background clicks; off refuses them outside Bypass. Agents in Bypass can always use them."
            value={settings.values.backgroundGestures}
            disabled={settings.saving || hasDraft}
            onValueChange={(on) => save({ ...settings.values, backgroundGestures: on })}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Blocked apps" info="These built-in and additional app blocks apply outside Bypass. Bypass ignores input blocks, hidden-app rules and app/window restrictions, including terminals, system and credential apps. Saved rules resume when Bypass ends. Stop, pause, Escape twice, and the refusals to send input while you use the mouse or keyboard or while a macOS password or consent prompt is on screen remain enforced. Password-field values stay redacted, but screenshots may show sensitive visible content.">
        <SettingsCard>
          <SettingsInput label="Extra apps with input blocked" hint="Bundle IDs separated by commas or new lines." initialValue={settings.values.extraNoInput.join("\n")} disabled={settings.saving} onChangeText={setNoInput} />
          <SettingsInput label="Extra apps hidden and blocked" hint="Bundle IDs separated by commas or new lines." initialValue={settings.values.extraNoView.join("\n")} disabled={settings.saving} onChangeText={setNoView} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Advanced">
        <SettingsCard>
          <SettingsInput label="Computer tools port" hint="Default 6797. Applies after plugin reload; existing agents keep their old address." initialValue={String(settings.values.mcpPort)} disabled={settings.saving} onChangeText={setPort} />
          <SettingsAction label={hasDraft ? "Unsaved changes" : "Settings saved"} actionLabel={settings.saving ? "Saving settings" : "Save settings"} disabled={settings.saving || !hasDraft} error={inputError ?? settings.saveError} onPress={saveDrafts} />
        </SettingsCard>
      </SettingsSection>
    </>
  );
}
