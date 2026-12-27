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
  bypass: "Unrestricted app access without approvals. Ignores built-in app blocks, hidden-app rules and app/window restrictions, including terminals, system and credential apps, and Paseo permission controls. Background clicks and gestures work without their settings, and rate limits are five times higher. Visible content goes to the model provider. Stop, pause, cancellation, macOS permissions, exact-target checks and the refusal to send input while a macOS password or consent prompt is on screen remain enforced. Password-field values stay redacted.",
};
