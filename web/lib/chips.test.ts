import { expect, test } from "vitest";
import catalogue from "../../catalogue/catalogue.json";
import { byChip, chipIn, generationOf } from "./chips";

test("a description names its chip wherever the words put it, never a year or a size", () => {
  expect(["MacBook Pro (14-inch, 2021) · M1 Pro", "MacBook Air (13-inch, M3, 2024) · 8 cores", "Mac Studio (M2 Ultra, 2023)", "MacBook Neo", "Mac mini", "MacBook Air (A2337, 2020)", "M2-lab", ""].map(chipIn)).toEqual([
    "M1 Pro", "M3", "M2 Ultra", "A18 Pro", "", "", "", "",
  ]);
});

test("a generation holds its Pro, Max and Ultra; M1 comes first, A chips after every M and no chip last", () => {
  const chips = ["", "A18 Pro", "M10", "M2 Max", "M1 Ultra", "M1 Pro/Max/Ultra", "M2", "M1"];
  expect(byChip(chips, (c) => c)).toEqual([
    ["M1", ["M1 Ultra", "M1 Pro/Max/Ultra", "M1"]],
    ["M2", ["M2 Max", "M2"]],
    ["M10", ["M10"]],
    ["A18", ["A18 Pro"]],
    ["", [""]],
  ]);
});

test("a chip's items keep the order they came in", () => {
  expect(byChip(["b M2", "z M1", "a M2"], chipIn)).toEqual([["M1", ["z M1"]], ["M2", ["b M2", "a M2"]]]);
});

test("every Mac in the catalogue is found under its chip by its name", () => {
  const chips: Record<string, { name: string }> = catalogue.chips;
  const boards = Object.values<{ name: string; chip: string }>(catalogue.boards);
  expect(boards.map((b) => [b.name, generationOf(chipIn(b.name))])).toEqual(boards.map((b) => [b.name, generationOf(chips[b.chip].name)]));
});
