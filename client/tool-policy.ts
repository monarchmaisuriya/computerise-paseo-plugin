export function toolPolicyLines(blocked: readonly { provider: string; tools: readonly string[] }[]): string[] {
  return blocked.filter(({ tools }) => tools.length > 0).map(({ provider, tools }) => `Blocked by tool policy for ${provider}: ${tools.join(", ")}`);
}
