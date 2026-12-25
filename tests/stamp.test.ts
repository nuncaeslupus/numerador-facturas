import { OPS, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFString,
  StandardFonts,
  degrees,
} from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { PT_PER_MM } from "../src/position";
import {
  findOffPage,
  mergePdfs,
  needsPassword,
  openPdf,
  readPdf,
  stampPdf,
  type ReadPdf,
  type StampOptions,
} from "../src/stamp";

const MM = PT_PER_MM;
const OPTS: StampOptions = {
  fromX: "right",
  xMm: 10,
  fromY: "top",
  yMm: 10,
  font: "Helvetica",
  sizePt: 10,
  color: "#000000",
  background: false,
  boxColor: "#ffffff",
  boxPadMm: 1,
};

async function makePdf(pages: [number, number][], rotation = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const size of pages) doc.addPage(size).setRotation(degrees(rotation));
  return doc.save();
}

/** Text items per page, positioned in displayed-page points (origin top-left). */
async function readText(bytes: Uint8Array) {
  const pdf = await getDocument({ data: bytes.slice() }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const items = (await page.getTextContent()).items.flatMap((it) =>
      "str" in it && it.str
        ? [{ str: it.str, at: vp.convertToViewportPoint(it.transform[4], it.transform[5]) }]
        : [],
    );
    pages.push(items);
  }
  return pages;
}

/** Where the baseline-left of `text` should land for OPTS on a page `widthMm` wide. */
async function expectedBaseline(text: string, widthMm: number) {
  const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  return [
    (widthMm - 10) * MM - font.widthOfTextAtSize(text, 10),
    10 * MM + font.heightAtSize(10, { descender: false }),
  ];
}

describe("stampPdf", () => {
  it("test_stampPdf_three_pages_number_on_all", async () => {
    const a4: [number, number] = [210 * MM, 297 * MM];
    const out = await stampPdf(await makePdf([a4, a4, a4]), "F-0001", OPTS);
    const pages = await readText(out);
    expect(pages).toHaveLength(3);
    for (const items of pages) expect(items.map((i) => i.str)).toEqual(["F-0001"]);
  });

  it("test_stampPdf_receipt_size_top_right_keeps_margin", async () => {
    const out = await stampPdf(await makePdf([[210 * MM, 99 * MM]]), "F-0001", OPTS);
    const [[item]] = await readText(out);
    const [x, y] = await expectedBaseline("F-0001", 210);
    expect(item.at[0]).toBeCloseTo(x, 1);
    expect(item.at[1]).toBeCloseTo(y, 1);
  });

  it("test_stampPdf_rotated_page_places_text_visually", async () => {
    // A landscape-displayed page stored portrait with /Rotate 90: displayed width is 297 mm.
    for (const rot of [90, 180, 270]) {
      const stored: [number, number] = rot === 180 ? [297 * MM, 210 * MM] : [210 * MM, 297 * MM];
      const out = await stampPdf(await makePdf([stored], rot), "F-0001", OPTS);
      const [[item]] = await readText(out);
      const [x, y] = await expectedBaseline("F-0001", 297);
      expect(item.at[0], `rotate ${rot}`).toBeCloseTo(x, 1);
      expect(item.at[1], `rotate ${rot}`).toBeCloseTo(y, 1);
    }
  });

  it("test_stampPdf_background_draws_white_rect", async () => {
    const page = [[210 * MM, 297 * MM]] as [number, number][];
    const fills = async (background: boolean, more: Partial<StampOptions> = {}) => {
      const out = await stampPdf(await makePdf(page), "F-0001", { ...OPTS, background, ...more });
      const ops = await (
        await (await getDocument({ data: out }).promise).getPage(1)
      ).getOperatorList();
      return ops.fnArray.flatMap((fn, i) =>
        fn === OPS.setFillRGBColor ? [ops.argsArray[i][0]] : [],
      );
    };
    expect(await fills(true)).toEqual(["#ffffff", "#000000"]);
    expect(await fills(false)).toEqual(["#000000"]);
  });

  it("test_stampPdf_black_box_white_text_uses_chosen_colors", async () => {
    const out = await stampPdf(await makePdf([[210 * MM, 297 * MM]]), "F-0001", {
      ...OPTS,
      background: true,
      boxColor: "#000000",
      color: "#ffffff",
    });
    const ops = await (
      await (await getDocument({ data: out }).promise).getPage(1)
    ).getOperatorList();
    const fills = ops.fnArray.flatMap((fn, i) =>
      fn === OPS.setFillRGBColor ? [ops.argsArray[i][0]] : [],
    );
    expect(fills).toEqual(["#000000", "#ffffff"]);
  });

  it("rejects a corrupt file", async () => {
    await expect(stampPdf(new Uint8Array([1, 2, 3]), "x", OPTS)).rejects.toThrow();
  });

  // iSEDQuickPDF emits an empty content stream tagged /Filter /FlateDecode with no bytes.
  // Stamping shifts it mid-array, and strict viewers blank the page on the failed inflate.
  it("strips the bogus filter off an empty FlateDecode content stream", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    page.drawRectangle({ x: 20, y: 20, width: 100, height: 100 });
    const empty = PDFRawStream.of(
      doc.context.obj({ Filter: PDFName.of("FlateDecode"), Length: 0 }),
      new Uint8Array(0),
    );
    const emptyRef = doc.context.register(empty);
    const contents = page.node.get(PDFName.of("Contents"));
    const refs = contents instanceof PDFArray ? contents.asArray() : [contents!];
    page.node.set(PDFName.of("Contents"), doc.context.obj([emptyRef, ...refs]));

    const out = await stampPdf(await doc.save(), "F-0001", OPTS);

    const re = await PDFDocument.load(out);
    const c = re.getPage(0).node.Contents();
    const streams = c instanceof PDFArray ? c.asArray().map((r) => re.context.lookup(r)) : [c];
    const stillBad = streams.filter(
      (s) =>
        s instanceof PDFRawStream && s.contents.length === 0 && s.dict.get(PDFName.of("Filter")),
    );
    expect(stillBad).toHaveLength(0);
    expect(streams.some((s) => s instanceof PDFRawStream && s.contents.length > 0)).toBe(true);
    expect((await readText(out))[0].map((t) => t.str)).toContain("F-0001");
  });
});

it("mergePdfs keeps every page in order", async () => {
  const a = await stampPdf(await makePdf([[595, 842]]), "A", OPTS);
  const b = await stampPdf(
    await makePdf([
      [595, 842],
      [595, 842],
    ]),
    "B",
    OPTS,
  );
  const pages = await readText(await mergePdfs([a, b]));
  expect(pages.map((p) => p[0].str)).toEqual(["A", "B", "B"]);
});

describe("openPdf", () => {
  async function encrypted(userPassword: string): Promise<Uint8Array> {
    const doc = await PDFDocument.create();
    doc.addPage([595, 842]);
    doc.encrypt({ userPassword, ownerPassword: `${userPassword}-owner` });
    return doc.save();
  }

  it("test_openPdf_owner_only_encryption_opens_without_password", async () => {
    const { bytes } = await openPdf(await encrypted(""));
    const pages = await readText(await stampPdf(bytes, "F-0009", OPTS));
    expect(pages[0].map((t) => t.str)).toContain("F-0009");
  });

  it("test_openPdf_user_password_missing_or_wrong_needs_password", async () => {
    const data = await encrypted("abrir");
    for (const pw of [undefined, "mal"]) {
      const err = await openPdf(data, pw).catch((e: unknown) => e);
      expect(needsPassword(err)).toBe(true);
    }
  });

  it("test_openPdf_user_password_given_returns_plain_bytes", async () => {
    const { bytes } = await openPdf(await encrypted("abrir"), "abrir");
    expect((await PDFDocument.load(bytes)).isEncrypted).toBe(false);
  });
});

/** A file with one signature field, signed or still empty, reached through a parent field. */
async function withSignatureField(signed: boolean, userPassword?: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  const { context } = doc;
  const kid = context.obj({
    T: PDFString.of("firma"),
    ...(signed ? { V: context.obj({ Type: "Sig" }) } : {}),
  });
  const parent = context.obj({ FT: "Sig", Kids: [context.register(kid)] });
  doc.catalog.set(
    PDFName.of("AcroForm"),
    context.obj({ SigFlags: 3, Fields: [context.register(parent)] }),
  );
  if (userPassword) doc.encrypt({ userPassword, ownerPassword: `${userPassword}-owner` });
  return doc.save();
}

describe("readPdf", () => {
  it.each([0.4, 0.7])("test_readPdf_file_cut_off_at_%d_is_not_accepted", async (part) => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 6; i++) doc.addPage([595, 842]).drawText(`página ${i}`);
    const whole = await doc.save({ useObjectStreams: false });
    expect(((await readPdf(whole)) as ReadPdf).pages).toHaveLength(6);
    expect(await readPdf(whole.slice(0, Math.floor(whole.length * part)))).toBe("incompletePdf");
  });

  it("test_readPdf_tells_locked_from_invalid", async () => {
    const locked = await withSignatureField(false, "abrir");
    expect(await readPdf(locked)).toBe("lockedPdf");
    expect(await readPdf(locked, "mal")).toBe("lockedPdf");
    expect(await readPdf(new TextEncoder().encode("no soy un PDF"))).toBe("invalidPdf");
  });

  it("test_readPdf_reports_a_signature_only_when_there_is_one", async () => {
    const signed = async (bytes: Uint8Array, pw?: string) =>
      ((await readPdf(bytes, pw)) as ReadPdf).signed;
    expect(await signed(await withSignatureField(true))).toBe(true);
    expect(await signed(await withSignatureField(true, "abrir"), "abrir")).toBe(true);
    expect(await signed(await withSignatureField(false))).toBe(false);
    expect(await signed(await makePdf([[595, 842]]))).toBe(false);
  });
});

describe("page fit", () => {
  const fits = async (width: number, o: Partial<StampOptions>, number = "F-0001") => {
    const file = { pages: [{ width, height: 100 }] };
    return (await findOffPage([{ file, number }], { ...OPTS, ...o })).length === 0;
  };

  it("test_number_wider_than_the_space_left_does_not_fit", async () => {
    expect(await fits(210, {})).toBe(true);
    expect(await fits(20, {})).toBe(false); // the anchor is inside, the text is not
    expect(await fits(210, { yMm: 98 })).toBe(false);
    expect(await fits(210, { xMm: -1 })).toBe(false);
  });

  it("test_the_box_counts_too", async () => {
    expect(await fits(210, { xMm: 0 })).toBe(true);
    expect(await fits(210, { xMm: 0, background: true })).toBe(false);
  });

  it("test_only_the_files_that_fail_are_returned", async () => {
    const a4 = { pages: [{ width: 210, height: 297 }] };
    const mixed = { pages: [...a4.pages, { width: 20, height: 297 }] };
    const items = [a4, mixed].map((file) => ({ file, number: "F-0001" }));
    expect(await findOffPage(items, OPTS)).toEqual([mixed]);
  });

  it.each([0, 90])("test_user_unit_is_applied_to_size_and_stamp_rotated_%d", async (rotation) => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 300]);
    page.setRotation(degrees(rotation));
    page.node.set(PDFName.of("UserUnit"), PDFNumber.of(2));
    const bytes = await doc.save();

    const { pages } = (await readPdf(bytes)) as ReadPdf;
    expect(pages[0].width).toBeCloseTo(600 / MM);

    const [[text]] = await readText(await stampPdf(bytes, "F-1", OPTS));
    const [x, y] = await expectedBaseline("F-1", 600 / MM);
    expect(text.at[0]).toBeCloseTo(x, 1);
    expect(text.at[1]).toBeCloseTo(y, 1);
  });
});
