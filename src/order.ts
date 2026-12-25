interface Sortable {
  name: string;
  lastModified: number;
}

export type SortBy = "name" | "date";

const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });

/** Natural name order ("f2" < "f10") or oldest-modified first. Stable; returns a new array. */
export function sortFiles<T extends Sortable>(files: readonly T[], by: SortBy): T[] {
  return [...files].sort((a, b) =>
    by === "name" ? collator.compare(a.name, b.name) : a.lastModified - b.lastModified,
  );
}

/**
 * The list after adding files. The order decides which number each invoice gets, so once the
 * user has arranged it by hand (`manual`) the new files go after the ones already there.
 */
export function addInOrder<T extends Sortable>(
  list: readonly T[],
  added: readonly T[],
  by: SortBy,
  manual: boolean,
): T[] {
  return manual ? [...list, ...sortFiles(added, by)] : sortFiles([...list, ...added], by);
}

/** Splits `incoming` into files not seen before and repeats (same name, size and date). */
export function splitDuplicates<T extends Sortable & { size: number }>(
  existing: readonly T[],
  incoming: readonly T[],
): { fresh: T[]; repeated: T[] } {
  const key = (f: T) => JSON.stringify([f.name, f.size, f.lastModified]);
  const seen = new Set(existing.map(key));
  const fresh: T[] = [];
  const repeated: T[] = [];
  for (const f of incoming) {
    (seen.has(key(f)) ? repeated : fresh).push(f);
    seen.add(key(f));
  }
  return { fresh, repeated };
}
