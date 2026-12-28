import { z } from "zod";
import { lineItemsArraySchema } from "@/lib/validations/line-items";
import { RECURRING_DEFAULT_SORT, RECURRING_SORT_VALUES } from "@/lib/list-sort";

export const RECURRING_FREQUENCIES = [
  "weekly",
  "monthly",
  "every_2_months",
  "quarterly",
  "every_6_months",
  "annually",
  "custom",
] as const;

export const RECURRING_FREQUENCY_LABELS: Record<(typeof RECURRING_FREQUENCIES)[number], string> = {
  weekly: "Weekly",
  monthly: "Monthly",
  every_2_months: "Every 2 months",
  quarterly: "Quarterly",
  every_6_months: "Every 6 months",
  annually: "Annually",
  custom: "Custom",
};

const recurringInvoiceFields = z.object({
  customer_id: z.string().uuid("Choose a customer."),
  description: z.string().trim().min(1, "Enter a description.").max(200),
  frequency: z.enum(RECURRING_FREQUENCIES),
  custom_interval_days: z.union([z.literal(""), z.coerce.number().int().positive()]).default(""),
  end_date: z.union([z.literal(""), z.string()]).default(""),
  payment_terms_days: z.union([z.literal(""), z.coerce.number().int().min(0)]).default(""),
  prices_include_vat: z.boolean().default(false),
  auto_generate: z.boolean().default(true),
  auto_send_email: z.boolean().default(false),
  notes: z.string().max(2000).default(""),
  terms: z.string().max(2000).default(""),
  line_items: lineItemsArraySchema,
});

const customIntervalRule = {
  message: "Enter a custom interval in days.",
  path: ["custom_interval_days"],
};
const hasCustomInterval = (data: { frequency: string; custom_interval_days: "" | number }) =>
  data.frequency !== "custom" || data.custom_interval_days !== "";

/** A new recurring invoice: it needs a start date. */
export const recurringInvoiceSchema = recurringInvoiceFields
  .extend({ start_date: z.string({ error: "Enter a start date." }).min(1, "Enter a start date.") })
  .refine(hasCustomInterval, customIntervalRule);
export type RecurringInvoiceInput = z.infer<typeof recurringInvoiceSchema>;

/** Editing one: the start date is fixed once the schedule exists, so the edit form does not have the field. */
export const recurringInvoiceUpdateSchema = recurringInvoiceFields.refine(hasCustomInterval, customIntervalRule);

export const RECURRING_STATUSES = ["active", "paused", "cancelled"] as const;

export const recurringInvoiceSearchSchema = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum([...RECURRING_STATUSES, "all"] as const).default("active"),
  // An unknown value (old bookmark, edited link) falls back to the default rather than erroring the page.
  sort: z.enum(RECURRING_SORT_VALUES).catch(RECURRING_DEFAULT_SORT),
  page: z.coerce.number().int().min(1).default(1),
});
export type RecurringInvoiceSearchInput = z.infer<typeof recurringInvoiceSearchSchema>;
