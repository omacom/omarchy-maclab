import { expect, test } from "vitest";
import { readChart } from "./chart";

const chart = {
  type: "line",
  title: "m2-max boot times",
  unit: "s",
  series: [{ name: "m2-max", colour: 2, points: [["14:20", 14.8], ["14:25", 13.9]] }],
};

test("reads a chart that fits the schema", () => {
  expect(readChart(JSON.stringify(chart))).toEqual(chart);
});

test.each([
  ["JSON that does not parse", "{type: line"],
  ["no JSON at all", ""],
  ["JSON that is not an object", "[1, 2]"],
  ["a type of chart there is not", JSON.stringify({ ...chart, type: "pie" })],
  ["a point that is not a number", JSON.stringify({ ...chart, series: [{ name: "a", points: [["x", "1"], ["y", 2]] }] })],
  ["one point", JSON.stringify({ ...chart, series: [{ name: "a", points: [["x", 1]] }] })],
  ["a colour the design does not have", JSON.stringify({ ...chart, series: [{ name: "a", colour: 7, points: chart.series[0].points }] })],
  ["seven series", JSON.stringify({ ...chart, series: Array(7).fill(chart.series[0]) })],
  [
    "series with other points",
    JSON.stringify({ ...chart, series: [chart.series[0], { name: "b", points: [["14:25", 1], ["14:30", 2]] }] }),
  ],
  [
    "series whose points differ only where joined they would not",
    JSON.stringify({
      ...chart,
      series: [
        { name: "a", points: [["x\u0000y", 1], ["z", 2]] },
        { name: "b", points: [["x", 1], ["y\u0000z", 2]] },
      ],
    }),
  ],
  ["a key the schema does not name", JSON.stringify({ ...chart, script: "alert(1)" })],
])("reads no chart from %s", (_, json) => {
  expect(readChart(json)).toBeUndefined();
});
