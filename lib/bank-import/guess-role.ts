import type { ColumnRole } from "@/lib/bank-import/types";

/** Best guess at what a statement column holds, from its header. The user can change any of them on the import screen. */
export function guessRole(header: string): ColumnRole {
  const h = header.toLowerCase();
  if (h.includes("date")) return "date";
  if (h.includes("balance")) return "balance";
  if (h.includes("debit") || h.includes("withdrawal") || h.includes("payment out")) return "debit";
  if (h.includes("credit") || h.includes("deposit") || h.includes("payment in")) return "credit";
  if (h.includes("amount") || h.includes("value")) return "amount";
  if (h.includes("ref")) return "reference";
  if (h.includes("desc") || h.includes("narrative") || h.includes("detail")) return "description";
  return "ignore";
}
