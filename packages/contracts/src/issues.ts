// Helpers for the referential checks in lane-graph.ts and network.ts. Internal:
// not exported from the package.

export interface ContractIssue {
  path: (string | number)[];
  message: string;
}

export function indexById<T extends { id: string }>(
  items: readonly T[],
  collection: string,
  issues: ContractIssue[],
): Map<string, T> {
  const byId = new Map<string, T>();
  items.forEach((item, i) => {
    if (byId.has(item.id)) {
      issues.push({ path: [collection, i, 'id'], message: `Duplicate id "${item.id}"` });
    }
    byId.set(item.id, item);
  });
  return byId;
}
