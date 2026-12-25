import { expect, it } from "vitest";
import { planBatch, type BatchFile } from "../src/batch";

const options = { template: "F/{n:4}", bundle: (a: string, b: string) => `lote_${a}_a_${b}` };
const files: BatchFile[] = [
  { name: "a.pdf" },
  { name: "b.pdf", problem: "lockedPdf" },
  { name: "c.pdf" },
];

it("test_planBatch_files_with_a_problem_take_no_number", () => {
  const { items, skipped, bundle } = planBatch(files, { ...options, start: 9 });
  expect(items.map((i) => [i.number, i.output])).toEqual([
    ["F/0009", "F-0009_a.pdf"],
    ["F/0010", "F-0010_c.pdf"],
  ]);
  expect(skipped.map((s) => s.name)).toEqual(["b.pdf"]);
  expect(bundle).toBe("lote_F-0009_a_F-0010");
});

it("test_planBatch_end_counts_only_the_files_it_numbers", () => {
  expect(planBatch(files, { ...options, end: 20 }).items[0].number).toBe("F/0019");
});

it("test_planBatch_without_files_ignores_end_but_checks_the_rest", () => {
  expect(planBatch([], { ...options, start: 5, end: 20 }).items).toEqual([]);
  expect(() => planBatch([], { ...options, template: "F" })).toThrow();
  expect(() => planBatch([], { ...options, start: 1.5 })).toThrow();
});
