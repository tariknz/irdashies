export function createLovelyIdLookup(
  entries: Readonly<Record<string, unknown>>
) {
  let ids: Map<string, string> | undefined;
  const compact = (id: string) => id.replace(/[^a-z0-9]/g, '');

  return (query: string): string | undefined => {
    if (!ids) {
      ids = new Map();
      for (const id of Object.keys(entries)) {
        const lower = id.toLowerCase();
        ids.set(id, id);
        ids.set(lower, id);
        ids.set(compact(lower), id);
      }
    }
    const lower = query.toLowerCase();
    return ids.get(query) ?? ids.get(lower) ?? ids.get(compact(lower));
  };
}
