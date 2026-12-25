import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { planBatch, type BatchFile } from "../src/batch";
import { sortFiles } from "../src/order";
import { zipFiles } from "../src/output";
import {
  findOffPage,
  mergePdfs,
  readPdf,
  stampPdf,
  type ReadPdf,
  type StampOptions,
} from "../src/stamp";

export interface NumberRequest {
  paths: string[];
  template: string;
  start?: number;
  end?: number;
  sortBy: "name" | "date" | "given";
  outputDir?: string;
  merge: boolean;
  zip: boolean;
  password?: string;
  dryRun: boolean;
  stamp: StampOptions;
}

export interface NumberReport {
  dryRun: boolean;
  count: number;
  outputDir: string;
  files: { source: string; number: string; output: string }[];
  /** Sources with a digital signature: it stays valid in the original, not in the numbered copy. */
  signed: string[];
  merged?: string;
  zip?: string;
}

interface Source extends BatchFile, ReadPdf {
  path: string;
}

const isPdf = (p: string) => path.extname(p).toLowerCase() === ".pdf";

/** Absolute paths only: a server's working directory is whatever its client started it in. */
async function listPdfs(paths: string[]): Promise<string[]> {
  const found = new Set<string>();
  for (const p of paths) {
    if (!path.isAbsolute(p)) throw new Error(`La ruta debe ser absoluta: ${p}`);
    if (!(await stat(p)).isDirectory()) {
      found.add(path.normalize(p));
      continue;
    }
    // Sorted, so the order never depends on the filesystem; stat, so symlinks count as files.
    for (const name of (await readdir(p)).sort()) {
      const file = path.join(p, name);
      if (isPdf(name) && (await stat(file)).isFile()) found.add(file);
    }
  }
  if (!found.size) throw new Error("No hay ningún PDF en las rutas indicadas");
  return [...found];
}

async function inOrder(files: string[], by: NumberRequest["sortBy"]): Promise<string[]> {
  if (by === "given") return files;
  const items = await Promise.all(
    files.map(async (file) => ({
      file,
      name: path.basename(file),
      lastModified: (await stat(file)).mtimeMs,
    })),
  );
  return sortFiles(items, by).map((i) => i.file);
}

async function readAll(files: string[], password?: string): Promise<Source[]> {
  const read: Source[] = [];
  for (const file of files) {
    const base = { path: file, name: path.basename(file) };
    const raw = await readFile(file).catch(() => null); // without permission, or gone meanwhile
    const pdf = raw ? await readPdf(raw, password) : "invalidPdf";
    read.push(
      typeof pdf === "string"
        ? { ...base, bytes: new Uint8Array(), pages: [], signed: false, problem: pdf }
        : { ...base, ...pdf },
    );
  }
  return read;
}

/**
 * Unlike the web page, which skips what it cannot read and shows it, an unattended run must not
 * leave a gap in a correlative series.
 */
function assertNoneSkipped(skipped: Source[]): void {
  if (!skipped.length) return;
  const list = (files: Source[]) => files.map((f) => f.path).join(", ");
  const locked = skipped.filter((f) => f.problem === "lockedPdf");
  const broken = skipped.filter((f) => f.problem !== "lockedPdf");
  const problems = [
    ...(locked.length ? [`Protegidos con contraseña: ${list(locked)}`] : []),
    ...(broken.length ? [`Ilegibles o incompletos: ${list(broken)}`] : []),
  ];
  throw new Error(`No se ha numerado nada. ${problems.join(". ")}`);
}

async function assertFree(targets: string[]): Promise<void> {
  const taken: string[] = [];
  for (const t of targets) {
    const found = await stat(t).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (found) taken.push(t);
  }
  if (taken.length) throw new Error(`Ya existen, no se sobrescriben: ${taken.join(", ")}`);
}

/**
 * Numbers a batch into new files: originals are never touched and nothing is overwritten.
 * ponytail: holds the whole batch in memory; thousands of large scans would need batches.
 */
export async function numberInvoices(r: NumberRequest): Promise<NumberReport> {
  const files = await readAll(await inOrder(await listPdfs(r.paths), r.sortBy), r.password);
  assertNoneSkipped(files.filter((f) => f.problem));

  const { items, bundle } = planBatch(files, {
    template: r.template,
    start: r.start,
    end: r.end,
    bundle: (first, last) => `facturas_${first}_a_${last}`,
  });
  const offPage = await findOffPage(items, r.stamp);
  if (offPage.length) {
    const list = offPage.map((f) => f.path).join(", ");
    throw new Error(`El número no cabe entero en la página en: ${list}`);
  }

  const outputDir = r.outputDir ?? path.join(path.dirname(files[0].path), "numeradas");
  if (!path.isAbsolute(outputDir)) throw new Error(`La ruta debe ser absoluta: ${outputDir}`);
  const output = (name: string) => path.join(outputDir, name);
  const plan = items.map((i) => ({
    source: i.file.path,
    number: i.number,
    output: output(i.output),
  }));
  const merged = r.merge ? output(`${bundle}.pdf`) : undefined;
  const zip = r.zip ? output(`${bundle}.zip`) : undefined;
  const report: NumberReport = {
    dryRun: r.dryRun,
    count: items.length,
    outputDir,
    files: plan,
    signed: files.filter((f) => f.signed).map((f) => f.path),
    merged,
    zip,
  };

  await assertFree([
    ...plan.map((p) => p.output),
    ...(merged ? [merged] : []),
    ...(zip ? [zip] : []),
  ]);
  if (r.dryRun) return report;

  // Everything is built before the first write, and a failed write removes what this run wrote:
  // a partial batch would leave a gap in the series and block the retry.
  const stamped: Uint8Array[] = [];
  for (const { file, number } of items) stamped.push(await stampPdf(file.bytes, number, r.stamp));

  const outputs: [string, Uint8Array][] = plan.map((p, i) => [p.output, stamped[i]]);
  if (merged) outputs.push([merged, await mergePdfs(stamped)]);
  if (zip) {
    const entries = items.map((item, i) => ({ name: item.output, data: stamped[i] }));
    outputs.push([zip, zipFiles(entries)]);
  }

  await mkdir(outputDir, { recursive: true });
  const written: string[] = [];
  try {
    for (const [file, data] of outputs) {
      written.push(file);
      await writeFile(file, data, { flag: "wx" });
    }
  } catch (e) {
    // EEXIST: that file is not ours, it appeared after the check above.
    if ((e as NodeJS.ErrnoException).code === "EEXIST") written.pop();
    await Promise.all(written.map((f) => rm(f, { force: true })));
    throw e;
  }
  return report;
}
