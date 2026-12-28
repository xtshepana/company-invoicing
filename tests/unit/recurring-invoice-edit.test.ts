import { beforeEach, describe, expect, it, vi } from "vitest";

// Editing an existing recurring invoice: the edit form has no start date (it is fixed once the schedule exists),
// so saving must not demand one. It used to fail with "Invalid input: expected string, received undefined".
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/services/auth", () => ({ requireModuleAccess: vi.fn(async () => ({ id: "user-1" })) }));
vi.mock("@/server/services/audit", () => ({ recordAuditLog: vi.fn() }));

const state = { rpcCalls: [] as { fn: string; args: Record<string, unknown> }[] };
vi.mock("@/lib/config/system-settings", () => ({ getCompanySettings: async () => ({ recurring_billing_day: 26 }) }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      return { data: "recurring-id", error: null };
    },
  }),
}));

import { createRecurringInvoiceAction, updateRecurringInvoiceAction } from "@/server/actions/recurring-invoice-actions";

/** What the edit form posts: every field except the start date. */
function editForm(over: Record<string, string> = {}): FormData {
  const data = new FormData();
  const fields: Record<string, string> = {
    id: "00000000-0000-4000-8000-0000000000aa",
    customer_id: "00000000-0000-4000-8000-000000000001",
    description: "Monthly service",
    frequency: "monthly",
    end_date: "",
    payment_terms_days: "",
    notes: "",
    terms: "",
    line_items: JSON.stringify([{ description: "Monthly service", quantity: 1, unit_price: 199, discount_percent: 0, vat_rate: 0 }]),
    ...over,
  };
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeEach(() => {
  state.rpcCalls = [];
});

describe("updateRecurringInvoiceAction", () => {
  it("saves an edit that carries no start date", async () => {
    const result = await updateRecurringInvoiceAction({}, editForm());

    expect(result?.error).toBeUndefined();
    expect(state.rpcCalls).toHaveLength(1);
    expect(state.rpcCalls[0].fn).toBe("update_recurring_invoice");
    expect(state.rpcCalls[0].args.p_description).toBe("Monthly service");
    expect(state.rpcCalls[0].args).not.toHaveProperty("p_start_date");
  });

  it("still rejects an edit that has no customer", async () => {
    const result = await updateRecurringInvoiceAction({}, editForm({ customer_id: "" }));

    expect(result?.error).toMatch(/customer/i);
    expect(state.rpcCalls).toEqual([]);
  });
});

describe("createRecurringInvoiceAction", () => {
  it("still asks for a start date when creating", async () => {
    const result = await createRecurringInvoiceAction({}, editForm());

    expect(result?.error).toMatch(/start date/i);
    expect(state.rpcCalls).toEqual([]);
  });
});
