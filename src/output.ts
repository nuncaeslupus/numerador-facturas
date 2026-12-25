import { zipSync } from "fflate";

/** Replaces the characters file systems do not allow in a name. */
export const safeName = (name: string): string => name.replace(/[/\\:*?"<>|]/g, "-");

/** outputName("F/0001", "a.pdf") → "F-0001_a.pdf" */
export function outputName(number: string, original: string): string {
  return `${safeName(number)}_${original}`;
}

/** PDFs are already compressed, so store without deflate. */
export function zipFiles(files: { name: string; data: Uint8Array }[]): Uint8Array {
  return zipSync(Object.fromEntries(files.map((f) => [f.name, [f.data, { level: 0 }]])));
}
