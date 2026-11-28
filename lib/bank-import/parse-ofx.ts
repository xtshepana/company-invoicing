import type { ParsedSpreadsheet } from "@/lib/bank-import/types";

/** The columns an OFX file is turned into. The import screen recognises these headers and maps them on its own. */
export const OFX_HEADERS = ["Date", "Description", "Reference", "Amount"];

const SNIFF_BYTES = 4096;

/**
 * True for the Open Financial Exchange formats banks offer under "Quicken", "Microsoft Money" and "OFX": OFX 1.x
 * (SGML, with a plain-text header), OFX 2.x (XML) and Microsoft Money's OFC. Looks at the content, so a statement
 * saved as .txt still works.
 */
export function looksLikeOfx(text: string): boolean {
  return /OFXHEADER\s*:|<OFX[\s>]|<OFC[\s>]/i.test(text.slice(0, SNIFF_BYTES));
}

/**
 * OFX 1.x declares its character set in the header; South African banks commonly send Windows-1252, which is not
 * UTF-8, so an accented name read as UTF-8 would come out as replacement characters.
 */
export function decodeOfxBytes(bytes: ArrayBuffer): string {
  const head = new TextDecoder("latin1").decode(bytes.slice(0, SNIFF_BYTES));
  const charset = /CHARSET\s*:\s*([\w-]+)/i.exec(head)?.[1]?.toLowerCase();
  const legacy = charset === "1252" || charset === "windows-1252" || charset === "iso-8859-1" || charset === "latin1";
  return new TextDecoder(legacy ? "windows-1252" : "utf-8").decode(bytes);
}

/**
 * Reads the transactions out of an OFX/OFC statement. Works on the tags directly rather than as XML, because OFX 1.x
 * leaves leaf tags unclosed (`<TRNAMT>-50.00` with no end tag) and so is not well-formed. Every transaction in the file
 * is returned, across all accounts, in file order.
 */
export function parseOfx(text: string): ParsedSpreadsheet {
  if (!looksLikeOfx(text)) throw new Error("This is not an OFX file.");

  const rows: string[][] = [];
  for (const block of transactionBlocks(text)) {
    const fields = readFields(block);
    const date = fields.get("DTPOSTED") ? ofxDate(fields.get("DTPOSTED")!) : "";
    const amount = fields.get("TRNAMT") ? ofxAmount(fields.get("TRNAMT")!) : "";
    if (!date || !amount) continue;

    const name = fields.get("NAME") ?? fields.get("PAYEE") ?? "";
    const memo = fields.get("MEMO") ?? "";
    const description = name || memo || fields.get("TRNTYPE") || "";
    // The memo usually carries the payer's own reference; when it is all there is, it is already the description.
    const reference = name && memo && memo !== name ? memo : fields.get("CHECKNUM") || fields.get("REFNUM") || "";

    rows.push([date, description, reference, amount]);
  }

  return rows.length === 0 ? { headers: [], rows: [] } : { headers: OFX_HEADERS, rows, format: "ofx" };
}

/** Each <STMTTRN>...</STMTTRN>, tolerating a missing end tag (the next transaction or the end of the list closes it). */
function transactionBlocks(text: string): string[] {
  const blocks: string[] = [];
  const open = /<STMTTRN>/gi;
  const starts: number[] = [];
  for (let match = open.exec(text); match; match = open.exec(text)) starts.push(match.index + match[0].length);

  starts.forEach((start, index) => {
    const nextStart = index + 1 < starts.length ? starts[index + 1] - "<STMTTRN>".length : text.length;
    const slice = text.slice(start, nextStart);
    const end = slice.search(/<\/STMTTRN>|<\/BANKTRANLIST>|<\/CCSTMTRS>|<\/STMTRS>|<\/ACCTSTMT>/i);
    blocks.push(end === -1 ? slice : slice.slice(0, end));
  });
  return blocks;
}

/** Leaf tags of one block as TAG -> value. The value runs to the next tag or line break, which covers both OFX flavours. */
function readFields(block: string): Map<string, string> {
  const fields = new Map<string, string>();
  const tag = /<([A-Z0-9.]+)>([^<\r\n]*)/gi;
  for (let match = tag.exec(block); match; match = tag.exec(block)) {
    const value = decodeEntities(match[2]).trim();
    const name = match[1].toUpperCase();
    if (value && !fields.has(name)) fields.set(name, value);
  }
  return fields;
}

/** YYYYMMDD with an optional time and zone ("20261110120000[2:SAST]") -> the posting date as YYYY-MM-DD. */
function ofxDate(value: string): string {
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(value.trim());
  return match ? `${match[1]}-${match[2]}-${match[3]}` : "";
}

/** The spec allows a period or a comma as the decimal mark; the import expects a plain "1234.56". */
function ofxAmount(value: string): string {
  let text = value.trim().replace(/\s/g, "");
  const lastDot = text.lastIndexOf(".");
  const lastComma = text.lastIndexOf(",");
  if (lastComma > lastDot) text = text.replace(/\./g, "").replace(",", ".");
  else text = text.replace(/,/g, "");
  return /^[-+]?\d*\.?\d+$/.test(text) ? text : "";
}

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#0?39;/gi, "'")
    .replace(/&amp;/gi, "&");
}
