import { describe, expect, it } from "vitest";
import { NumberingError, resolveRange } from "../src/format";
import { LANGS, loadLang, pickLang } from "../src/i18n";

describe("i18n", () => {
  it.each(LANGS)("test_dictionary_%s_has_no_empty_strings", async (lang) => {
    for (const [k, v] of Object.entries(await loadLang(lang)))
      if (typeof v === "string") expect(v, k).not.toBe("");
  });

  it("test_pickLang_matches_base_tag_else_english", () => {
    expect(pickLang(["fr-CA", "en"])).toBe("fr");
    expect(pickLang(["zh-Hans-CN"])).toBe("zh");
    expect(pickLang(["pt-BR", "de"])).toBe("pt");
    expect(pickLang(["ca-ES"])).toBe("ca");
    expect(pickLang(["ja-JP"])).toBe("ja");
    expect(pickLang(["nl-NL", "de"])).toBe("de");
    expect(pickLang(["nl-NL"])).toBe("en");
  });

  it("test_numbering_error_translates_with_its_args", async () => {
    const err = (() => {
      try {
        resolveRange(10, 4, 60);
      } catch (e) {
        return e as NumberingError;
      }
    })()!;
    expect(err.key).toBe("errMismatch");
    expect(
      (await loadLang("en")).errMismatch(...(err.args as [number, number, number, number])),
    ).toBe("4 to 60 is 57 numbers, but there are 10 files");
  });
});
