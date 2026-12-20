import { z } from "zod";

// A chart in a docs page is the JSON inside a <lab-chart> element:
//
//   <lab-chart>{"type": "line", "title": "m2-max boot times", "unit": "s",
//     "series": [{"name": "m2-max", "colour": 2,
//                 "points": [["14:20", 14.8], ["14:25", 13.9]]}]}</lab-chart>
//
// A line per series, at most six, each in one of the design's six chart
// colours. Anything else is not a chart, and the page shows a note in its
// place.
export const chartSchema = z
  .object({
    type: z.literal("line"),
    title: z.string().min(1).max(80),
    unit: z.string().max(8).optional(),
    series: z
      .array(
        z
          .object({
            name: z.string().min(1).max(40),
            colour: z.number().int().min(1).max(6).optional(),
            points: z
              .array(z.tuple([z.string().max(20), z.number().finite()]))
              .min(2)
              .max(500),
          })
          .strict(),
      )
      .min(1)
      .max(6),
  })
  .strict()
  // Every series is drawn against the same points, so each names them alike.
  .refine(
    ({ series: [first, ...others] }) =>
      others.every(
        (line) => line.points.length === first.points.length && line.points.every(([at], n) => at === first.points[n][0]),
      ),
    { message: "every series has the same points, in the same order" },
  );

export type Chart = z.infer<typeof chartSchema>;

// The chart a page's JSON describes, or undefined if it is not valid JSON or
// not a chart.
export function readChart(json: string): Chart | undefined {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return undefined;
  }
  const chart = chartSchema.safeParse(value);
  return chart.success ? chart.data : undefined;
}
