// What a page makes of labd's answer, as the web's labd client will map it
// (ticket 143): a page labd refuses is "not found", or the sign-in page for a
// signed-out viewer; anything else it cannot answer is its sentence.

export type Answer<T> =
  | { kind: "ok"; data: T }
  | { kind: "not-found" }
  | { kind: "sign-in" }
  | { kind: "error"; sentence: string };

// answerOf is the answer of a call labd answered with status.
export function answerOf<T>(status: number, data: () => T, sentence = "labd is not answering."): Answer<T> {
  if (status >= 200 && status < 300) return { kind: "ok", data: data() };
  if (status === 401) return { kind: "sign-in" };
  if (status === 403 || status === 404) return { kind: "not-found" };
  return { kind: "error", sentence };
}
