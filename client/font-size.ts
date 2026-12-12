import type { PluginTheme } from "@getpaseo/plugin";

type FontKey = keyof NonNullable<PluginTheme["fontSize"]>;

// Paseo's default sizes (FONT_SIZE in the app's styles/theme.ts). A size that differs from its key's
// default keeps the same ratio to the user's chosen size.
const PASEO_DEFAULT: Record<FontKey, number> = { code: 12, content: 15, sm: 12, base: 14, lg: 16, xl: 18, "2xl": 20, "3xl": 22, "4xl": 26 };

// Returns `original` unchanged on hosts that send no font sizes.
export function fontSize(theme: Pick<PluginTheme, "fontSize">, key: FontKey, original: number): number {
  const scale = theme.fontSize?.[key];
  return scale === undefined ? original : Math.round((original * scale) / PASEO_DEFAULT[key]);
}
