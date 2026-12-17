export type BuiltInBlock = { bundleId: string; name: string; level: "no-input" | "no-view" };

export const PASEO_BUNDLE_ID = "sh.paseo.desktop";

// macOS processes that own password, authentication and consent prompts. No input is posted while one
// of their windows is on screen, in every mode, because a prompt can open over the app being typed into.
export const SYSTEM_PROMPT_OWNERS: readonly string[] = [
  "com.apple.SecurityAgent",
  "com.apple.LocalAuthentication.UIAgent",
  "com.apple.accessibility.universalAccessAuthWarn",
  "com.apple.coreservices.uiagent",
  "com.apple.CoreLocationAgent",
  "com.apple.UserNotificationCenter",
];

export const BUILT_IN_BLOCKS: readonly BuiltInBlock[] = [
  { bundleId: PASEO_BUNDLE_ID, name: "Paseo", level: "no-input" },
  { bundleId: "com.apple.Terminal", name: "Terminal", level: "no-input" },
  { bundleId: "com.googlecode.iterm2", name: "iTerm2", level: "no-input" },
  { bundleId: "dev.warp.Warp-Stable", name: "Warp", level: "no-input" },
  { bundleId: "com.mitchellh.ghostty", name: "Ghostty", level: "no-input" },
  { bundleId: "com.apple.ScriptEditor2", name: "Script Editor", level: "no-input" },
  { bundleId: "com.apple.Automator", name: "Automator", level: "no-input" },
  { bundleId: "com.apple.shortcuts", name: "Shortcuts", level: "no-input" },
  { bundleId: "com.apple.dt.Xcode", name: "Xcode", level: "no-input" },
  { bundleId: "com.microsoft.VSCode", name: "Visual Studio Code", level: "no-input" },
  { bundleId: "com.todesktop.230313mzl4w4u92", name: "Cursor", level: "no-input" },
  { bundleId: "com.anthropic.claudefordesktop", name: "Claude", level: "no-input" },
  { bundleId: "com.apple.systempreferences", name: "System Settings", level: "no-input" },
  { bundleId: "com.apple.keychainaccess", name: "Keychain Access", level: "no-view" },
  { bundleId: "com.apple.Passwords", name: "Passwords", level: "no-view" },
  { bundleId: "com.1password.1password", name: "1Password", level: "no-view" },
  { bundleId: "com.bitwarden.desktop", name: "Bitwarden", level: "no-view" },
  { bundleId: "com.apple.SecurityAgent", name: "macOS password prompt", level: "no-view" },
  { bundleId: "com.apple.LocalAuthentication.UIAgent", name: "macOS authentication prompt", level: "no-view" },
  { bundleId: "com.apple.accessibility.universalAccessAuthWarn", name: "macOS accessibility consent", level: "no-view" },
  { bundleId: "com.apple.coreservices.uiagent", name: "macOS app security prompt", level: "no-view" },
  { bundleId: "com.apple.CoreLocationAgent", name: "macOS location consent", level: "no-view" },
  { bundleId: "com.apple.UserNotificationCenter", name: "macOS system alert", level: "no-view" },
];
