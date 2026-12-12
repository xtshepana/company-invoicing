import { beforeEach, describe, expect, it, vi } from "vitest";

// Recording a payment must not email the customer. Every dependency that could send one is mocked, with a customer that
// has an address and a company that has settings, so a re-introduced confirmation email would be caught here.
vi.mock("server-only", () => ({}));

const sendEmail = vi.fn(async () => ({ sent: true }));
const recordAuditLog = vi.fn(async () => undefined);
const rpc = vi.fn(async () => ({ data: "11111111-1111-4111-8111-111111111111", error: null }));
const redirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT ${url}`);
});

vi.mock("next/navigation", () => ({ redirect: (url: string) => redirect(url) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/services/auth", () => ({ requireModuleAccess: async () => ({ id: "user-1" }) }));
vi.mock("@/server/services/audit", () => ({ recordAuditLog: (...args: unknown[]) => recordAuditLog(...(args as [])) }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ rpc: (...args: unknown[]) => rpc(...(args as [])) }) }));
vi.mock("@/server/services/email", () => ({ sendEmail: (...args: unknown[]) => sendEmail(...(args as [])) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabaseClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ single: async () => ({ data: { email: "accounts@acme.co.za", company_name: "Acme Attorneys" } }) }),
      }),
    }),
  }),
}));
vi.mock("@/lib/config/system-settings", () => ({
  getCompanySettings: async () => ({
    company_name: "THETHA TELECOM (PTY)LTD",
    default_currency: "ZAR",
    accounts_notification_email: "accounts@thethatelecom.co.za",
    email: "info@thethatelecom.co.za",
    phone: "",
    website: "",
    address_physical: "",
    registration_number: "",
    vat_number: "",
    logo_url: null,
    brand_color: null,
  }),
}));

const { recordPaymentAction } = await import("@/server/actions/payment-actions");

function paymentForm(extra: Record<string, string> = {}) {
  const formData = new FormData();
  const fields: Record<string, string> = {
    customer_id: "22222222-2222-4222-8222-222222222222",
    payment_date: "2026-12-12",
    amount: "299",
    payment_method: "eft",
    bank_reference: "KIC033",
    description: "",
    notes: "",
    invoice_allocations: "[]",
    ...extra,
  };
  for (const [key, value] of Object.entries(fields)) formData.set(key, value);
  return formData;
}

describe("recordPaymentAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("records the payment, audits it and redirects to it, without emailing the customer", async () => {
    await expect(recordPaymentAction({}, paymentForm())).rejects.toThrow("NEXT_REDIRECT /payments/11111111-1111-4111-8111-111111111111");

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(recordAuditLog).toHaveBeenCalledTimes(1);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("does not email the customer for a payment matched from the bank screen either", async () => {
    const bankTransactionId = "33333333-3333-4333-8333-333333333333";
    await expect(recordPaymentAction({}, paymentForm({ bank_transaction_id: bankTransactionId }))).rejects.toThrow("NEXT_REDIRECT");

    expect(rpc).toHaveBeenCalledWith("record_payment", expect.objectContaining({ p_source: "bank_reconciliation" }));
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("still rejects an invalid payment before recording anything", async () => {
    const result = await recordPaymentAction({}, paymentForm({ amount: "0" }));

    expect(result.error).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
