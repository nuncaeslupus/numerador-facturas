import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PDFDocument, PDFName } from "@cantoo/pdf-lib";
import { expect, test as base, type Page } from "@playwright/test";
import { unzipSync } from "fflate";

// Every test also fails on a console error, a CSP violation or a request to another origin.
const test = base.extend<{ watched: void }>({
  watched: [
    async ({ page, baseURL }, use) => {
      const problems: string[] = [];
      page.on("console", (m) => {
        if (m.type() === "error") problems.push(m.text());
      });
      page.on("pageerror", (e) => problems.push(e.message));
      page.on("request", (r) => {
        const { protocol, origin } = new URL(r.url());
        if (protocol.startsWith("http") && origin !== new URL(baseURL!).origin)
          problems.push(`request to ${r.url()}`);
      });
      await page.goto("./");
      await use();
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

const [password, otherPassword] = [randomUUID(), randomUUID()];

interface PdfOptions {
  pages?: number;
  size?: [number, number];
  password?: string;
  signed?: boolean;
}

async function pdf(name: string, o: PdfOptions = {}) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < (o.pages ?? 1); i++) doc.addPage(o.size ?? [595, 842]).drawText(name);
  if (o.signed) {
    const { context } = doc;
    const field = context.register(context.obj({ FT: "Sig", V: context.obj({ Type: "Sig" }) }));
    doc.catalog.set(PDFName.of("AcroForm"), context.obj({ Fields: [field] }));
  }
  if (o.password) doc.encrypt({ userPassword: o.password, ownerPassword: `${o.password}-owner` });
  const buffer = Buffer.from(await doc.save({ useObjectStreams: false }));
  return { name, mimeType: "application/pdf", buffer };
}

type Upload = Awaited<ReturnType<typeof pdf>>;
const add = (page: Page, ...files: Upload[]) => page.locator("#files").setInputFiles(files);
const row = (page: Page, name: string) => page.locator("#list li", { hasText: name });

/** The list as "number name" lines, waiting until it matches. */
const expectList = (page: Page, lines: string[]) =>
  expect
    .poll(() =>
      page
        .locator("#list li")
        .evaluateAll((all) =>
          all.map((li) => [".num", ".name"].map((s) => li.querySelector(s)!.textContent).join(" ")),
        ),
    )
    .toEqual(lines);

const three = () => Promise.all(["f10.pdf", "f2.pdf", "f1.pdf"].map((n) => pdf(n)));

test("numbers in natural order, previews and downloads a ZIP", async ({ page }) => {
  await add(page, ...(await three()));
  await expectList(page, ["F-0001 f1.pdf", "F-0002 f2.pdf", "F-0003 f10.pdf"]);
  await expect(page.locator("#sheet canvas")).toHaveCount(1);
  const drawn = await page.locator("#sheet canvas").evaluate((c: HTMLCanvasElement) => {
    const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height / 10);
    return data.some((v, i) => i % 4 === 0 && v < 100);
  });
  expect(drawn, "the number is drawn at the top").toBe(true);

  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#run")]);
  expect(download.suggestedFilename()).toBe("facturas_F-0001_a_F-0003.zip");
  const zip = unzipSync(await readFile(await download.path()));
  expect(Object.keys(zip)).toEqual(["F-0001_f1.pdf", "F-0002_f2.pdf", "F-0003_f10.pdf"]);

  await page.click("#continue");
  await expectList(page, []);
  await expect(page.locator("#start")).toHaveValue("4");
});

test("an order made by hand survives adding files, and the preview stays", async ({ page }) => {
  await add(page, ...(await three()));
  await row(page, "f1.pdf").locator('[data-act="down"]').click();
  await expectList(page, ["F-0001 f2.pdf", "F-0002 f1.pdf", "F-0003 f10.pdf"]);
  await expect(page.locator("#previewName")).toContainText("2/3 · f1.pdf");

  await add(page, await pdf("a.pdf"));
  await expectList(page, ["F-0001 f2.pdf", "F-0002 f1.pdf", "F-0003 f10.pdf", "F-0004 a.pdf"]);

  await page.selectOption("#sortBy", "date");
  await page.selectOption("#sortBy", "name");
  await expectList(page, ["F-0001 a.pdf", "F-0002 f1.pdf", "F-0003 f2.pdf", "F-0004 f10.pdf"]);
  await expect(page.locator("#previewName")).toContainText("2/4 · f1.pdf");
  await row(page, "a.pdf").locator('[data-act="del"]').click();
  await expect(page.locator("#previewName")).toContainText("1/3 · f1.pdf");
});

test("rows can be dragged", async ({ page }) => {
  await add(page, ...(await three()));
  await expectList(page, ["F-0001 f1.pdf", "F-0002 f2.pdf", "F-0003 f10.pdf"]);
  await row(page, "f10.pdf").dragTo(row(page, "f1.pdf"));
  await expectList(page, ["F-0001 f10.pdf", "F-0002 f1.pdf", "F-0003 f2.pdf"]);
});

test("a click on the preview moves the number", async ({ page }) => {
  await add(page, await pdf("a.pdf"));
  const canvas = page.locator("#sheet canvas");
  const { width, height } = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: width / 2, y: height / 2 } });
  await expect.poll(async () => Math.round(+(await page.inputValue("#xMm")))).toBe(105);
  expect(Math.round(+(await page.inputValue("#yMm")) / 2)).toBe(74);
});

test("cut-off, repeated and other files are told, not numbered", async ({ page }) => {
  const whole = await pdf("cortado.pdf", { pages: 6 });
  const cut = { ...whole, buffer: whole.buffer.subarray(0, Math.floor(whole.buffer.length * 0.4)) };
  await add(page, await pdf("a.pdf"), cut, {
    name: "notas.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("x"),
  });
  await expectList(page, ["F-0001 a.pdf", "— cortado.pdf"]);
  await expect(row(page, "cortado.pdf")).toContainText("PDF incompleto o dañado");
  await expect(page.locator("#skipped")).toContainText("cortado.pdf");
  await expect(page.locator("#status")).toContainText("1 archivo(s) ignorado(s)");

  // Chosen again from disk, a file keeps its date; setInputFiles stamps a new one each time.
  const { buffer } = await pdf("r.pdf");
  await page.evaluate((base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const file = () => new File([bytes], "r.pdf", { type: "application/pdf", lastModified: 1 });
    for (let i = 0; i < 2; i++) {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file());
      document.getElementById("drop")!.dispatchEvent(new DragEvent("drop", { dataTransfer }));
    }
  }, buffer.toString("base64"));
  await expect(page.locator("#status")).toContainText("Ya estaba(n) en la lista: r.pdf");
  await expect(row(page, "r.pdf")).toHaveCount(1);
});

test("a number that does not fit on some page blocks the run", async ({ page }) => {
  await add(page, await pdf("a4.pdf"), await pdf("tique.pdf", { size: [60, 300] }));
  await expect(row(page, "tique.pdf")).toContainText("el número no cabe en la página");
  await expect(page.locator("#offPage")).toContainText("tique.pdf");
  await expect(page.locator("#run")).toBeDisabled();
  await page.fill("#xMm", "0");
  await expect(page.locator("#run")).toBeEnabled();
  await expect(page.locator("#offPage")).toBeHidden();
});

test("a locked file asks for its password without showing it", async ({ page }) => {
  await add(
    page,
    await pdf("a.pdf"),
    await pdf("b.pdf", { password }),
    await pdf("c.pdf", { password }),
    await pdf("d.pdf", { password: otherPassword }),
  );
  const field = page.locator("#password");
  await expect(field).toHaveAttribute("type", "password");
  await expect(page.locator("#passwordLabel")).toContainText("b.pdf");
  await field.fill(randomUUID());
  await field.press("Enter");
  await expect(page.locator("#passwordLabel")).toContainText("Contraseña incorrecta");
  await field.fill(password);
  await page.click("#passwordForm [type=submit]");
  await expect(page.locator("#passwordLabel")).toContainText("d.pdf"); // c.pdf needed no asking
  await page.keyboard.press("Escape");
  await expectList(page, ["F-0001 a.pdf", "F-0002 b.pdf", "F-0003 c.pdf", "— d.pdf"]);
});

test("a locked file that was skipped can be tried again", async ({ page }) => {
  const { buffer } = await pdf("b.pdf", { password });
  const choose = () =>
    page.evaluate((base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(
        new File([bytes], "b.pdf", { type: "application/pdf", lastModified: 1 }),
      );
      document.getElementById("drop")!.dispatchEvent(new DragEvent("drop", { dataTransfer }));
    }, buffer.toString("base64"));
  await choose();
  await page.click("#passwordSkip");
  await expectList(page, ["— b.pdf"]);
  await choose();
  await page.fill("#password", password);
  await page.keyboard.press("Enter");
  await expectList(page, ["F-0001 b.pdf"]);
});

test("nothing is numbered while files are still being read", async ({ page }) => {
  await add(page, await pdf("a.pdf"));
  await expect(page.locator("#run")).toBeEnabled();
  await add(page, await pdf("b.pdf", { password }));
  await expect(page.locator("#passwordDialog")).toBeVisible();
  await expect(page.locator("#run")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.locator("#run")).toBeEnabled();
});

test("a signed invoice carries a warning and is numbered", async ({ page }) => {
  await add(page, await pdf("firmada.pdf", { signed: true }));
  await expect(row(page, "firmada.pdf")).toContainText("la copia numerada pierde la firma");
  await expect(page.locator("#run")).toBeEnabled();
});

test("wrong numbers are explained; the end is not remembered", async ({ page }) => {
  await add(page, await pdf("a.pdf"));
  await page.fill("#start", "1.5");
  await expect(page.locator("#range")).toContainText("deben ser enteros");
  await expect(page.locator("#run")).toBeDisabled();
  await page.fill("#start", "");
  await page.fill("#end", "7");
  await expectList(page, ["F-0007 a.pdf"]);
  await page.reload();
  await expect(page.locator("#end")).toHaveValue("");
});

test("ZIP and joined PDF both arrive", async ({ page }) => {
  await add(page, await pdf("a.pdf"), await pdf("b.pdf", { pages: 2 }));
  await page.check("#merge");
  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));
  await page.click("#run");
  await expect(page.locator("#status")).toContainText("Hecho: 2");
  await expect
    .poll(() => downloads)
    .toEqual(["facturas_F-0001_a_F-0002.zip", "facturas_F-0001_a_F-0002.pdf"]);
});

test("a file dropped outside the box does not replace the page", async ({ page }) => {
  const prevented = await page.evaluate(() =>
    ["dragover", "drop"].map(
      (type) =>
        !document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true })),
    ),
  );
  expect(prevented).toEqual([true, true]);
});

test("every language loads and is remembered", async ({ page }) => {
  const codes = await page
    .locator("#lang option")
    .evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value));
  expect(codes).toHaveLength(9);
  for (const code of codes) {
    await page.selectOption("#lang", code);
    await expect(page.locator("html")).toHaveAttribute("lang", code);
    await expect(page.locator("#run")).not.toBeEmpty();
  }
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", codes.at(-1)!);
});
