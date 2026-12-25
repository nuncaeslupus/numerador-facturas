import { formatNumber, resolveRange } from "./format";
import { outputName, safeName } from "./output";

/** Why a file cannot be numbered. Also the dictionary key of its message. */
export type FileProblem = "lockedPdf" | "invalidPdf" | "incompletePdf";

export interface BatchFile {
  name: string;
  problem?: FileProblem;
}

export interface BatchOptions {
  template: string;
  start?: number;
  end?: number;
  /** Name, without extension, for what holds the whole batch. */
  bundle: (first: string, last: string) => string;
}

export interface BatchItem<T> {
  file: T;
  number: string;
  output: string;
}

export interface Batch<T> {
  /** The files to number, in the order given. */
  items: BatchItem<T>[];
  /** Files with a problem: they take no number. The web shows them, the MCP refuses the batch. */
  skipped: T[];
  bundle: string;
  start: number;
}

/**
 * Decides which number and output name each file gets: the one place for it, shared by the web
 * and the MCP server. Throws NumberingError when the template or the range is wrong.
 */
export function planBatch<T extends BatchFile>(files: readonly T[], o: BatchOptions): Batch<T> {
  const ok = files.filter((f) => !f.problem);
  // With nothing to number yet, still report a wrong template or start.
  const { start } = resolveRange(ok.length || 1, o.start, ok.length ? o.end : undefined);
  const first = formatNumber(o.template, start);
  const items = ok.map((file, i) => {
    const number = formatNumber(o.template, start + i);
    return { file, number, output: outputName(number, file.name) };
  });
  return {
    start,
    items,
    skipped: files.filter((f) => f.problem),
    bundle: safeName(o.bundle(first, items.at(-1)?.number ?? first)),
  };
}
