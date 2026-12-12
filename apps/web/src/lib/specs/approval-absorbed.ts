/**
 * Waiting specs that another waiting spec already absorbs.
 *
 * A consolidation copies a spec into another one and names it in the new
 * head's `replaces` (replaces.ts). Approving that head retires what it
 * replaces (defaultRetireChoice), so a replaced spec that is also waiting is
 * not a decision of its own: the inbox and Review all show it as one line
 * under the spec that absorbs it, not as a second row to read and approve.
 * Nothing is dropped. Every folded row stays reachable under the row it
 * folds into, and a cycle of specs replacing each other stays unfolded.
 */
export interface AbsorbedSpec { specId: string; title: string }

export function foldAbsorbed<T extends { specId: string; title: string; replaces: readonly string[] }>(rows: readonly T[]): Array<T & { absorbs: AbsorbedSpec[] }> {
  const byId = new Map(rows.map((r) => [r.specId, r]));
  const named = new Set(rows.flatMap((r) => r.replaces.filter((id) => id !== r.specId && byId.has(id))));
  const owner = new Map<string, string>();
  // Walk down from each row no other waiting row names; each folded row goes to the first top row that reaches it.
  for (const top of rows) {
    if (named.has(top.specId)) continue;
    const queue = [...top.replaces];
    while (queue.length) {
      const id = queue.shift()!;
      if (id === top.specId || owner.has(id) || !byId.has(id)) continue;
      owner.set(id, top.specId);
      queue.push(...byId.get(id)!.replaces);
    }
  }
  return rows
    .filter((r) => !owner.has(r.specId))
    .map((r) => ({
      ...r,
      absorbs: rows.filter((x) => owner.get(x.specId) === r.specId).map((x) => ({ specId: x.specId, title: x.title })),
    }));
}
