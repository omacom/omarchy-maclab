// Search over the docs pages, made from the pages themselves when the web
// reads them and kept in the web's memory: a query never leaves the web.

export type Searchable = { href: string; title: string; section: string; headings: string[]; text: string };
export type Found = { href: string; title: string; section: string; excerpt: string };

type Entry = Searchable & { words: { title: string[]; headings: string[]; text: string[] } };
export type SearchIndex = Entry[];

// Words: letters and digits of any script, in lower case. "6.12.8" and
// "m2-max" are one word each, and also their parts.
export function words(text: string): string[] {
  const out: string[] = [];
  for (const [word] of text.toLowerCase().normalize("NFKC").matchAll(/[\p{L}\p{N}]+(?:[.\-_][\p{L}\p{N}]+)*/gu)) {
    out.push(word);
    if (/[.\-_]/.test(word)) out.push(...word.split(/[.\-_]/));
  }
  return out;
}

export function buildIndex(pages: Searchable[]): SearchIndex {
  return pages.map((page) => ({
    ...page,
    words: { title: words(page.title), headings: page.headings.flatMap(words), text: words(page.text) },
  }));
}

const maxTerms = 8;
const maxResults = 20;

// The pages that have every word of the query, as a word or the start of
// one, the best first: a word in the title counts most, then in a heading.
export function search(index: SearchIndex, query: string): Found[] {
  const terms = [...new Set(words(query.slice(0, 200)))].slice(0, maxTerms);
  if (terms.length === 0) return [];

  const scored: { entry: Entry; score: number }[] = [];
  for (const entry of index) {
    let score = 0;
    for (const term of terms) {
      const has = (list: string[]) => list.filter((word) => word.startsWith(term)).length;
      const inTitle = has(entry.words.title);
      const inHeadings = has(entry.words.headings);
      const inText = has(entry.words.text);
      if (inTitle + inHeadings + inText === 0) {
        score = 0;
        break;
      }
      score += 10 * inTitle + 4 * inHeadings + Math.min(inText, 10);
    }
    if (score > 0) scored.push({ entry, score });
  }

  return scored
    .sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title))
    .slice(0, maxResults)
    .map(({ entry }) => ({
      href: entry.href,
      title: entry.title,
      section: entry.section,
      excerpt: excerpt(entry.text, terms),
    }));
}

// A line of the text around the first word of the query it has.
function excerpt(text: string, terms: string[]) {
  const lower = text.toLowerCase();
  const at = Math.min(...terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0), text.length);
  // From and to a space, so that no word is cut.
  const space = text.indexOf(" ", Math.max(0, at - 60));
  const from = at <= 60 || space < 0 || space >= at ? 0 : space + 1;
  const end = text.lastIndexOf(" ", at + 120);
  const to = at + 120 >= text.length || end <= at ? text.length : end;
  return `${from > 0 ? "…" : ""}${text.slice(from, to).trim()}${to < text.length ? "…" : ""}`;
}
