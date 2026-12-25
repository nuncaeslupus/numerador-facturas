import {
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFPage,
  PDFRawStream,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
} from "@cantoo/pdf-lib";
import type { FileProblem } from "./batch";
import { NumberingError } from "./format";
import { PT_PER_MM, offsetsToPoint, type Offsets, type Size } from "./position";

export type FontName = `${StandardFonts}`;
export const FONTS = Object.values(StandardFonts).filter(
  (f) => f !== "Symbol" && f !== "ZapfDingbats",
);

export interface StampOptions extends Offsets {
  font: FontName;
  sizePt: number;
  color: string; // #rrggbb
  background: boolean;
  boxColor: string; // #rrggbb
  boxPadMm: number; // margin between the number and the box edge
}

/**
 * Opens a PDF, decrypting it when it is encrypted. Owner-only protection (opens without a
 * password) needs nothing; otherwise pass the user password. Decrypted files come back
 * re-saved without encryption, so later steps can load them plainly.
 */
export async function openPdf(
  bytes: Uint8Array,
  password = "",
): Promise<{ doc: PDFDocument; bytes: Uint8Array; signed: boolean }> {
  try {
    const doc = await PDFDocument.load(bytes);
    return { doc, bytes, signed: isSigned(doc) };
  } catch (e) {
    if (!(e instanceof EncryptedPDFError)) throw e;
  }
  const doc = await PDFDocument.load(bytes, { password, ignoreEncryption: true });
  // Saving the decrypted doc can keep /Encrypt in the trailer; a fresh doc cannot.
  // ponytail: copyPages drops outlines and forms — fine for invoices.
  const plain = await PDFDocument.create();
  for (const page of await plain.copyPages(doc, doc.getPageIndices())) plain.addPage(page);
  const out = await plain.save();
  return { doc: await PDFDocument.load(out), bytes: out, signed: isSigned(doc) };
}

/** True when openPdf failed for want of the right password. */
export const needsPassword = (e: unknown): boolean => /password/i.test((e as Error).message);

/** True when a signature field holds a signature. An empty one has nothing to lose. */
function isSigned(doc: PDFDocument): boolean {
  const { context, catalog } = doc;
  const seen = new Set<unknown>();
  const holdsSignature = (ref: unknown, inherited?: unknown): boolean => {
    if (seen.has(ref)) return false;
    seen.add(ref);
    const field = context.lookup(ref as PDFName);
    if (!(field instanceof PDFDict)) return false;
    const type = field.lookup(PDFName.of("FT")) ?? inherited;
    if (type === PDFName.of("Sig") && field.lookup(PDFName.of("V")) instanceof PDFDict) return true;
    const kids = field.lookup(PDFName.of("Kids"));
    return kids instanceof PDFArray && kids.asArray().some((k) => holdsSignature(k, type));
  };
  const form = catalog.lookup(PDFName.of("AcroForm"));
  const fields = form instanceof PDFDict ? form.lookup(PDFName.of("Fields")) : undefined;
  return fields instanceof PDFArray && fields.asArray().some((f) => holdsSignature(f));
}

/**
 * pdf-lib recovers what it can from a damaged file and saves the rest as if nothing had happened,
 * losing pages. Strict loading refuses most of those (but also sound encrypted files, so they load
 * normally), the end marker catches a download that stopped halfway (viewers also look for it in
 * the last 1024 bytes), and the page tree's own count catches lost pages.
 * ponytail: damage inside a page's content stream still passes; only rendering would notice.
 */
async function assertIntact(raw: Uint8Array, plain: boolean, password: string): Promise<void> {
  const doc = await PDFDocument.load(
    raw,
    plain ? { throwOnInvalidObject: true } : { password, ignoreEncryption: true },
  );
  const pages = doc.getPageCount();
  if (!pages || pages !== doc.catalog.Pages().Count().asNumber()) {
    throw new Error("Faltan páginas");
  }
  if (!new TextDecoder("latin1").decode(raw.subarray(-1024)).includes("%%EOF"))
    throw new Error("Archivo incompleto");
}

export interface ReadPdf {
  bytes: Uint8Array; // without encryption, ready for stampPdf
  pages: Size[]; // as displayed
  signed: boolean;
}

/** Opens a file and checks that it is whole. Returns the problem instead when it cannot be numbered. */
export async function readPdf(raw: Uint8Array, password = ""): Promise<ReadPdf | FileProblem> {
  let opened: Awaited<ReturnType<typeof openPdf>>;
  try {
    opened = await openPdf(raw, password);
  } catch (e) {
    return needsPassword(e) ? "lockedPdf" : "invalidPdf";
  }
  try {
    await assertIntact(raw, opened.bytes === raw, password);
    const pages = opened.doc.getPages().map(visibleSize);
    return { bytes: opened.bytes, pages, signed: opened.signed };
  } catch {
    return "incompletePdf";
  }
}

/** Points per unit of the page's user space, 1/72 inch unless the page says otherwise. */
function userUnit(page: PDFPage): number {
  const unit = page.node.lookup(PDFName.of("UserUnit"));
  return unit instanceof PDFNumber && unit.asNumber() > 0 ? unit.asNumber() : 1;
}

/** Size of the page as displayed (CropBox, rotation and UserUnit applied), in mm. */
export function visibleSize(page: PDFPage): Size {
  const { width, height } = page.getCropBox();
  const turned = page.getRotation().angle % 180 !== 0;
  const mm = userUnit(page) / PT_PER_MM;
  return { width: (turned ? height : width) * mm, height: (turned ? width : height) * mm };
}

/** Maps a point in displayed-page points (origin top-left, y down) to PDF user space. */
function toUser(page: PDFPage, px: number, py: number): { x: number; y: number } {
  const unit = userUnit(page);
  const vx = px / unit;
  const vy = py / unit;
  const { x: x0, y: y0, width: w, height: h } = page.getCropBox();
  switch (((page.getRotation().angle % 360) + 360) % 360) {
    case 90:
      return { x: x0 + vy, y: y0 + vx };
    case 180:
      return { x: x0 + w - vx, y: y0 + vy };
    case 270:
      return { x: x0 + w - vy, y: y0 + h - vx };
    default:
      return { x: x0 + vx, y: y0 + h - vy };
  }
}

function hexToRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** Where the number goes, in displayed-page points. The text grows inward from its reference edges. */
function textBox(size: Size, text: string, font: PDFFont, o: StampOptions) {
  const p = offsetsToPoint(o, size);
  const width = font.widthOfTextAtSize(text, o.sizePt);
  const height = font.heightAtSize(o.sizePt);
  return {
    left: p.x * PT_PER_MM - (o.fromX === "right" ? width : 0),
    top: p.y * PT_PER_MM - (o.fromY === "bottom" ? height : 0),
    width,
    height,
    pad: o.background ? o.boxPadMm * PT_PER_MM : 0,
  };
}

/** True when the whole number, with its box if it has one, falls inside a page of that size. */
export function fitsPage(size: Size, text: string, font: PDFFont, o: StampOptions): boolean {
  const { left, top, width, height, pad } = textBox(size, text, font, o);
  const slack = 0.01; // points, for rounding
  return (
    left - pad >= -slack &&
    top - pad >= -slack &&
    left + width + pad <= size.width * PT_PER_MM + slack &&
    top + height + pad <= size.height * PT_PER_MM + slack
  );
}

/**
 * The files in which the number would not fit on some page. Throws NumberingError when the font
 * cannot write the numbers.
 */
export async function findOffPage<T extends { pages: Size[] }>(
  items: readonly { file: T; number: string }[],
  o: StampOptions,
): Promise<T[]> {
  if (!items.length) return [];
  await checkEncodable(items[0].number, o.font);
  const font = await (await PDFDocument.create()).embedFont(o.font);
  return items
    .filter(({ file, number }) => file.pages.some((size) => !fitsPage(size, number, font, o)))
    .map(({ file }) => file);
}

function stampPage(page: PDFPage, text: string, font: PDFFont, o: StampOptions): void {
  const { left, top, width, height, pad } = textBox(visibleSize(page), text, font, o);
  const ascent = font.heightAtSize(o.sizePt, { descender: false });
  const rotate = degrees(page.getRotation().angle);
  const unit = userUnit(page);

  if (o.background) {
    page.drawRectangle({
      ...toUser(page, left - pad, top + height + pad),
      width: (width + 2 * pad) / unit,
      height: (height + 2 * pad) / unit,
      color: hexToRgb(o.boxColor),
      rotate,
    });
  }
  page.drawText(text, {
    ...toUser(page, left, top + ascent),
    size: o.sizePt / unit,
    font,
    color: hexToRgb(o.color),
    rotate,
  });
}

/**
 * Some producers (e.g. iSEDQuickPDF) emit an empty content stream marked `/Filter
 * /FlateDecode` with zero bytes — invalid, as Flate data needs at least a header. Left
 * first in `/Contents`, strict viewers (poppler, Chrome, Acrobat) tolerate it; but
 * stamping prepends a graphics-state wrapper, pushing it mid-array where the failed
 * inflate makes them abort the whole page (blank). Dropping the bogus filter from empty
 * streams — what qpdf does — makes `/Length 0` valid again. Lenient viewers (mupdf) were
 * never affected, which is why the page looked fine in some tools.
 */
function fixEmptyContentStreams(page: PDFPage): void {
  const { context } = page.node;
  const contents = page.node.Contents();
  const streams =
    contents instanceof PDFArray ? contents.asArray().map((r) => context.lookup(r)) : [contents];
  for (const s of streams) {
    if (s instanceof PDFRawStream && s.contents.length === 0) s.dict.delete(PDFName.of("Filter"));
  }
}

/** Stamps `text` on every page. Expects bytes from openPdf; throws on unreadable PDFs. */
export async function stampPdf(
  bytes: Uint8Array,
  text: string,
  o: StampOptions,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const font = await doc.embedFont(o.font);
  for (const page of doc.getPages()) {
    fixEmptyContentStreams(page);
    stampPage(page, text, font, o);
  }
  return doc.save();
}

export async function mergePdfs(docs: Uint8Array[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (const bytes of docs) {
    const src = await PDFDocument.load(bytes);
    for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
  }
  return out.save();
}

/**
 * Throws if a standard font cannot encode the text (e.g. characters outside WinAnsi).
 * encodeText cannot tell: it silently turns those characters into "?".
 */
export async function checkEncodable(text: string, fontName: FontName): Promise<void> {
  const doc = await PDFDocument.create();
  const known = new Set((await doc.embedFont(fontName)).getCharacterSet());
  const bad = [...text].filter((c) => !known.has(c.codePointAt(0) as number));
  if (bad.length)
    throw new NumberingError(`Fuera de WinAnsi: ${[...new Set(bad)].join(" ")}`, "fontUnsupported");
}
