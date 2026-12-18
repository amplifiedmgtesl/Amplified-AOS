/**
 * lib/messages/fill.ts
 *
 * Fills an email template's [bracketed] fill-ins. Pure: no I/O, safe on the
 * client (template editor preview) and the server (sending).
 *
 * Rules (PLAN.md §3c):
 * - [first name] is replaced by its value. Names ignore case and extra spaces.
 * - [first name!] is required: if it has no value it stays in brackets and
 *   the email can't be sent.
 * - A body line whose optional fill-in has no value is dropped, so an email
 *   never says "at ." when there's no venue.
 * - [items] on a line of its own becomes one line per item (shift), each
 *   filled from the template's item line. No items: the line is dropped
 *   ([items!]: blocks sending instead).
 * - A bracket AOS doesn't know (a typo like [frist name]) stays and blocks
 *   sending.
 *
 * Every fill-in in the subject is required: an empty one stays in brackets
 * and blocks sending (a subject like ": your schedule" never goes out).
 */

export type FillValues = Record<string, string | null | undefined>;

export interface TemplateText {
  subject: string;
  body: string;
  itemLine?: string | null;
}

export interface FillResult {
  subject: string;
  text: string;
  html: string;
  /** Required fill-ins with no value, as written (e.g. "pay date"). */
  missing: string[];
  /** Brackets that aren't a known fill-in. */
  unknown: string[];
  /** True when nothing is missing or unknown: the email may be sent. */
  ok: boolean;
}

/** Every fill-in AOS knows, grouped for the editor's insert buttons. */
export const FILL_INS: { group: string; names: string[] }[] = [
  { group: "Person", names: ["first name", "name", "email", "phone"] },
  { group: "Job", names: ["job", "job no", "client", "venue", "venue address", "dates"] },
  { group: "Pay", names: ["pay date", "total hours"] },
  { group: "Company", names: ["company name", "company phone", "company email", "company website"] },
  { group: "Sender", names: ["sender name"] },
  { group: "Crew texts", names: ["job link", "ppe link", "arrival", "lead", "lead phone", "city", "invite text", "calendar link", "payroll setup", "crew instructions", "job email"] },
  { group: "List", names: ["items"] },
];

/** Fill-ins for the item line (one per shift). Job fill-ins work there too. */
export const ITEM_FILL_INS: string[] = ["day", "date", "call time", "start", "end", "position", "hours", "job", "venue"];

const KNOWN = new Set<string>([...FILL_INS.flatMap((g) => g.names), ...ITEM_FILL_INS]);

const BRACKET = /\[([^\[\]\n]{1,40}?)(!?)\]/g;

export function normName(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

export function isKnownFillIn(name: string): boolean {
  return KNOWN.has(normName(name));
}

function valueOf(values: FillValues, name: string): string {
  const v = values[name];
  return v == null ? "" : String(v).trim();
}

interface LineOutcome {
  line: string | null; // null = drop
}

function fillLine(
  line: string,
  values: FillValues,
  dropWhenEmpty: boolean,
  missing: Set<string>,
  unknown: Set<string>,
  requireAll = false,
): LineOutcome {
  let drop = false;
  const out = line.replace(BRACKET, (whole, rawName: string, bang: string) => {
    const name = normName(rawName);
    if (!KNOWN.has(name)) {
      unknown.add(rawName.trim());
      return whole;
    }
    const v = valueOf(values, name);
    if (v) return v;
    if (bang || requireAll) {
      missing.add(name);
      return whole;
    }
    if (dropWhenEmpty) drop = true;
    return "";
  });
  return { line: drop ? null : out };
}

/** "Lead:  , 555" → "Lead: 555": the commas and spaces an empty fill-in leaves. */
export function tidyGaps(line: string): string {
  return line
    .replace(/(,\s*){2,}/g, ", ")
    .replace(/\s+,/g, ",")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/,\s*\./g, ".")
    .replace(/\s+([.,!?])/g, "$1")
    .replace(/\s+$/, "");
}

/** Lines that are only [items] or [items!] (any case, spaces allowed). */
const ITEMS_LINE = /^\s*\[\s*items\s*(!?)\]\s*$/i;

export function fillTemplate(
  tpl: TemplateText,
  values: FillValues,
  items: FillValues[] = [],
  opts: { keepLines?: boolean } = {},
): FillResult {
  const missing = new Set<string>();
  const unknown = new Set<string>();

  const subject = fillLine(tpl.subject ?? "", values, false, missing, unknown, true).line ?? "";

  const outLines: string[] = [];
  for (const line of (tpl.body ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const m = line.match(ITEMS_LINE);
    if (m) {
      if (items.length === 0) {
        if (m[1]) missing.add("items");
        continue;
      }
      const itemTpl = tpl.itemLine?.trim() ? tpl.itemLine : "";
      for (const item of items) {
        const merged = { ...values, ...item };
        // An item line keeps its line even if a fill-in is empty; it just
        // reads with a gap. Collapse the spaces that leaves.
        const r = fillLine(itemTpl ?? "", merged, false, missing, unknown).line ?? "";
        const tidy = r.replace(/[ \t]{3,}/g, "  ").replace(/\s+$/, "");
        if (tidy.trim()) outLines.push(tidy);
      }
      continue;
    }
    // A text is usually one line: keep it and tidy the gap an empty fill-in leaves.
    const r = fillLine(line, values, !opts.keepLines, missing, unknown);
    if (r.line !== null) outLines.push(opts.keepLines ? tidyGaps(r.line) : r.line.replace(/\s+$/, ""));
  }

  // A dropped line can leave two blank lines in a row; keep at most one, and
  // none at the start or end.
  const tidied: string[] = [];
  for (const l of outLines) {
    if (l.trim() === "" && (tidied.length === 0 || tidied[tidied.length - 1].trim() === "")) continue;
    tidied.push(l);
  }
  while (tidied.length && tidied[tidied.length - 1].trim() === "") tidied.pop();

  const text = tidied.join("\n");
  return {
    subject: subject.replace(/\s{2,}/g, " ").trim(),
    text,
    html: textToHtml(text),
    missing: [...missing],
    unknown: [...unknown],
    ok: missing.size === 0 && unknown.size === 0,
  };
}

/** Brackets in a filled text that weren't replaced (for a last check before sending). */
export function leftoverBrackets(text: string): string[] {
  const found: string[] = [];
  for (const m of text.matchAll(BRACKET)) found.push(m[0]);
  return found;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const URL_RE = /\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g;

/** Plain text → simple email HTML: paragraphs on blank lines, <br> on single ones, links clickable. */
export function textToHtml(text: string): string {
  const paras = text.split(/\n{2,}/).map((p) =>
    escapeHtml(p)
      .replace(URL_RE, (u) => `<a href="${u}">${u}</a>`)
      .replace(/\n/g, "<br>"),
  );
  const body = paras.map((p) => `<p style="margin:0 0 12px">${p}</p>`).join("");
  return `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;line-height:1.5;">${body}</body></html>`;
}
