// What labd answers a page's form asked as JSON (internal/server/form_json.go,
// FormAsked and FormDone in api/openapi.yaml), and its refusal: one sentence
// with the form's status. A form that takes something away answers its first
// press with the sentence to confirm, and changes nothing until it is sent
// again with confirm.

export type FormAsked = { confirm: string };
export type FormDone = { done: boolean };
export type FormRefused = { refused: string };

export type FormAnswer = FormAsked | FormDone | FormRefused;

export const asked = (a: unknown): a is FormAsked =>
  typeof a === "object" && a !== null && typeof (a as FormAsked).confirm === "string";
export const refused = (a: unknown): a is FormRefused =>
  typeof a === "object" && a !== null && typeof (a as FormRefused).refused === "string";

// What a page says when the web cannot reach labd for a form.
export const notReached = "The lab's web does not reach labd yet: nothing has changed.";
