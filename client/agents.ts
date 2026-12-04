type ListOptions = { includeBackground: true; page: { limit: number; cursor?: string } };

export async function listComputerAgents<T>(list: (options: ListOptions) => Promise<{ entries: T[]; pageInfo: { nextCursor: string | null } }>): Promise<T[]> {
  const entries: T[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await list({ includeBackground: true, page: { limit: 200, ...(cursor ? { cursor } : {}) } });
    entries.push(...page.entries);
    cursor = page.pageInfo.nextCursor ?? undefined;
    if (cursor && seen.has(cursor)) throw new Error("The agent list repeated a page; refresh to try again");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return entries;
}
