// The path this build is served under ("/next" for the preview, "" at the
// root), for an address Next's Link and router do not prefix themselves: a
// plain link, or a form's action for a browser without script.
export const basePath = process.env.LAB_WEB_BASE_PATH ?? "";

export const withBase = (path: string) => `${basePath}${path}`;
