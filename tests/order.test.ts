import { expect, it } from "vitest";
import { addInOrder, sortFiles, splitDuplicates } from "../src/order";

const f = (name: string, lastModified = 0) => ({ name, lastModified });

it("test_sortFiles_natural_name_orders_2_before_10", () => {
  const out = sortFiles([f("f10.pdf"), f("F2.pdf"), f("f1.pdf")], "name");
  expect(out.map((x) => x.name)).toEqual(["f1.pdf", "F2.pdf", "f10.pdf"]);
});

it("sorts by modification date, oldest first", () => {
  const out = sortFiles([f("a", 3), f("b", 1), f("c", 2)], "date");
  expect(out.map((x) => x.name)).toEqual(["b", "c", "a"]);
});

const names = (list: { name: string }[]) => list.map((x) => x.name);

it("test_adding_files_keeps_an_order_made_by_hand", () => {
  const byHand = [f("c"), f("a")];
  expect(names(addInOrder(byHand, [f("d10"), f("d2")], "name", true))).toEqual([
    "c",
    "a",
    "d2",
    "d10",
  ]);
  expect(names(addInOrder(byHand, [f("b")], "name", false))).toEqual(["a", "b", "c"]);
});

it("test_same_name_size_and_date_is_a_repeat", () => {
  const g = (name: string, size: number, lastModified: number) => ({ name, size, lastModified });
  const { fresh, repeated } = splitDuplicates(
    [g("a", 1, 1)],
    [g("a", 1, 1), g("a", 2, 1), g("a", 1, 2), g("b", 1, 1), g("b", 1, 1)],
  );
  expect(fresh).toEqual([g("a", 2, 1), g("a", 1, 2), g("b", 1, 1)]);
  expect(repeated).toEqual([g("a", 1, 1), g("b", 1, 1)]);
});
