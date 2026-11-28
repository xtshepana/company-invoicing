import { describe, expect, it } from "vitest";
import { decodeOfxBytes, looksLikeOfx, OFX_HEADERS, parseOfx } from "@/lib/bank-import/parse-ofx";
import { parseSpreadsheetFile } from "@/lib/bank-import/parse-file";
import { guessRole } from "@/lib/bank-import/guess-role";
import { normalizeRows } from "@/lib/bank-import/normalize-rows";
import type { ColumnMapping } from "@/lib/bank-import/types";

// OFX 1.x: a plain-text header, then SGML where leaf tags are not closed (`<TRNAMT>-50.00` has no end tag).
const SGML = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20261127120000<LANGUAGE>ENG</SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS>
<STMTRS><CURDEF>ZAR
<BANKACCTFROM><BANKID>250655<ACCTID>62012345678<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261101<DTEND>20261127
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261110000000[2:SAST]
<TRNAMT>2875.00
<FITID>20261110001
<NAME>FNB OB PMT Kati Technologies
<MEMO>KAT003
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261112
<TRNAMT>-50.00
<FITID>20261112002
<NAME>SERVICE FEE
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>10000.00<DTASOF>20261127</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

// OFX 2.x: well-formed XML.
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<?OFX OFXHEADER="200" VERSION="211" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20261110</DTPOSTED><TRNAMT>1,000.50</TRNAMT><FITID>1</FITID><NAME>Smith &amp; Sons</NAME><MEMO>INV-000012</MEMO></STMTTRN>
<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261111</DTPOSTED><TRNAMT>-250.00</TRNAMT><FITID>2</FITID><NAME>Rent</NAME></STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

// Microsoft Money's OFC is the same transaction block under a different root.
const OFC = `<OFC>
<ACCTSTMT><ACCTFROM><BANKID>250655<ACCTID>123<ACCTTYPE>0</ACCTFROM>
<STMTRS><BANKTRANLIST><DTSTART>20261101<DTEND>20261127
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261115<TRNAMT>500.00<FITID>9<NAME>EFT Payment<MEMO>MAH034</STMTTRN>
</BANKTRANLIST></STMTRS></ACCTSTMT></OFC>`;

describe("parseOfx", () => {
  it("reads an OFX 1.x (SGML) statement", () => {
    const parsed = parseOfx(SGML);
    expect(parsed.headers).toEqual(OFX_HEADERS);
    expect(parsed.format).toBe("ofx");
    expect(parsed.rows).toEqual([
      ["2026-11-10", "FNB OB PMT Kati Technologies", "KAT003", "2875.00"],
      ["2026-11-12", "SERVICE FEE", "", "-50.00"],
    ]);
  });

  it("reads an OFX 2.x (XML) statement, decoding entities and thousands separators", () => {
    expect(parseOfx(XML).rows).toEqual([
      ["2026-11-10", "Smith & Sons", "INV-000012", "1000.50"],
      ["2026-11-11", "Rent", "", "-250.00"],
    ]);
  });

  it("reads an OFC statement", () => {
    expect(parseOfx(OFC).rows).toEqual([["2026-11-15", "EFT Payment", "MAH034", "500.00"]]);
  });

  it("takes the posting date from the first eight digits, ignoring time and zone", () => {
    const text = SGML.replace("20261110000000[2:SAST]", "20261110235959.000[0:GMT]");
    expect(parseOfx(text).rows[0][0]).toBe("2026-11-10");
  });

  it("accepts a comma as the decimal mark", () => {
    const text = XML.replace("1,000.50", "1.234,56").replace("-250.00", "-50,5");
    expect(parseOfx(text).rows.map((row) => row[3])).toEqual(["1234.56", "-50.5"]);
  });

  it("uses the memo as the description when there is no name, and the cheque number as the reference", () => {
    const text = `<OFX><STMTTRN><DTPOSTED>20261110<TRNAMT>-75.00<CHECKNUM>0042<MEMO>Stationery</STMTTRN></OFX>`;
    expect(parseOfx(text).rows).toEqual([["2026-11-10", "Stationery", "0042", "-75.00"]]);
  });

  it("falls back to the transaction type when a transaction has no name or memo", () => {
    const text = `<OFX><STMTTRN><TRNTYPE>FEE<DTPOSTED>20261110<TRNAMT>-5.00</STMTTRN></OFX>`;
    expect(parseOfx(text).rows).toEqual([["2026-11-10", "FEE", "", "-5.00"]]);
  });

  it("skips a transaction with no date or amount instead of failing the file", () => {
    const text = `<OFX><STMTTRN><DTPOSTED>20261110<NAME>No amount</STMTTRN><STMTTRN><DTPOSTED>20261111<TRNAMT>10.00<NAME>Good</STMTTRN></OFX>`;
    expect(parseOfx(text).rows).toEqual([["2026-11-11", "Good", "", "10.00"]]);
  });

  it("copes with a transaction that is never closed", () => {
    const text = `<OFX><BANKTRANLIST><STMTTRN><DTPOSTED>20261110<TRNAMT>1.00<NAME>A<STMTTRN><DTPOSTED>20261111<TRNAMT>2.00<NAME>B</BANKTRANLIST></OFX>`;
    expect(parseOfx(text).rows.map((row) => row[1])).toEqual(["A", "B"]);
  });

  it("returns an empty result for a statement with no transactions", () => {
    expect(parseOfx(`<OFX><BANKTRANLIST></BANKTRANLIST></OFX>`)).toEqual({ headers: [], rows: [] });
  });

  it("rejects a file that is not OFX", () => {
    expect(() => parseOfx("Date,Description,Amount\n2026-11-10,Fee,-5")).toThrow("not an OFX file");
  });

  it("flows through the same normaliser as a CSV, with every column recognised from its header", () => {
    const parsed = parseOfx(SGML);
    const mapping: ColumnMapping = Object.fromEntries(parsed.headers.map((header, index) => [index, guessRole(header)]));
    expect(mapping).toEqual({ 0: "date", 1: "description", 2: "reference", 3: "amount" });

    const result = normalizeRows(parsed, mapping, "yyyy-MM-dd", false);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([
      { transaction_date: "2026-11-10", description: "FNB OB PMT Kati Technologies", reference: "KAT003", amount: 2875, balance_after: undefined },
      { transaction_date: "2026-11-12", description: "SERVICE FEE", reference: "", amount: -50, balance_after: undefined },
    ]);
  });
});

describe("looksLikeOfx", () => {
  it("recognises OFX 1.x, 2.x and OFC, and nothing else", () => {
    expect(looksLikeOfx(SGML)).toBe(true);
    expect(looksLikeOfx(XML)).toBe(true);
    expect(looksLikeOfx(OFC)).toBe(true);
    expect(looksLikeOfx("Date,Description,Amount\n2026-11-10,Fee,-5")).toBe(false);
  });
});

describe("decodeOfxBytes", () => {
  it("decodes Windows-1252 when the header says so (accented names would break as UTF-8)", () => {
    const bytes = Buffer.from("OFXHEADER:100\r\nCHARSET:1252\r\n\r\n<OFX><STMTTRN><NAME>Caf\xE9 Rand</STMTTRN></OFX>", "latin1");
    expect(decodeOfxBytes(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))).toContain("Café Rand");
  });

  it("decodes UTF-8 by default", () => {
    const bytes = Buffer.from("<?xml version=\"1.0\"?><OFX><STMTTRN><NAME>Café Rand</STMTTRN></OFX>", "utf8");
    expect(decodeOfxBytes(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))).toContain("Café Rand");
  });
});

describe("parseSpreadsheetFile", () => {
  it("reads a .ofx file", async () => {
    const parsed = await parseSpreadsheetFile(new File([SGML], "statement.ofx"));
    expect(parsed.format).toBe("ofx");
    expect(parsed.rows).toHaveLength(2);
  });

  it("reads OFX content even when the file has another extension", async () => {
    const parsed = await parseSpreadsheetFile(new File([XML], "statement.txt"));
    expect(parsed.format).toBe("ofx");
    expect(parsed.rows).toHaveLength(2);
  });

  it("still reads a CSV exactly as before", async () => {
    const parsed = await parseSpreadsheetFile(new File(["Date,Description,Amount\n2026-11-10,Deposit,100.00\n"], "statement.csv"));
    expect(parsed).toEqual({ headers: ["Date", "Description", "Amount"], rows: [["2026-11-10", "Deposit", "100.00"]] });
  });

  it("strips a byte-order mark from a CSV", async () => {
    const parsed = await parseSpreadsheetFile(new File(["﻿Date,Amount\n2026-11-10,5\n"], "statement.csv"));
    expect(parsed.headers).toEqual(["Date", "Amount"]);
  });

  it("rejects a .ofx file that is really something else", async () => {
    await expect(parseSpreadsheetFile(new File(["Date,Amount\n1,2\n"], "statement.ofx"))).rejects.toThrow();
  });
});
