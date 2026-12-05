import type { Mode } from "./contracts";

export const MODE_LABELS: Record<Mode, string> = {
  off: "Off",
  ask: "Ask before actions",
  auto: "Automatic",
  bypass: "Bypass approvals",
};

export const MODE_DESCRIPTIONS: Record<Mode, string> = {
  off: "No screen access or input actions.",
  ask: "Screen reads are allowed. Input actions need your approval.",
  auto: "Input actions run automatically. Command, Control, and Option shortcuts still ask.",
  bypass: "No action approvals, including global shortcuts. Can operate Paseo itself, including permission and approval controls. Shortcuts can affect other apps, including blocked apps. Stop, app/window restrictions, explicit app blocks, and other built-in blocks still apply.",
};
