import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthApiError, AuthRetryableFetchError, AuthUnknownError } from "@supabase/supabase-js";
import {
  SIGN_IN_RATE_LIMITED,
  SIGN_IN_UNAVAILABLE,
  SIGN_IN_WRONG_CREDENTIALS,
  signInErrorMessage,
} from "@/lib/auth/sign-in-error";

vi.mock("server-only", () => ({}));

const signInWithPassword = vi.fn();
const recordAuditLog = vi.fn(async () => undefined);
const redirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT ${url}`);
});

vi.mock("next/navigation", () => ({ redirect: (url: string) => redirect(url) }));
vi.mock("@/lib/env", () => ({ getServerEnv: () => ({}) }));
vi.mock("@/server/services/audit", () => ({ recordAuditLog: (...args: unknown[]) => recordAuditLog(...(args as [])) }));
vi.mock("@/server/services/auth", () => ({ requireUser: async () => ({ id: "user-1" }) }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { signInWithPassword: (...args: unknown[]) => signInWithPassword(...args), signOut: async () => ({}) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { is_active: true } }) }) }) }),
  }),
}));

const { loginAction } = await import("@/server/actions/auth-actions");

function loginForm() {
  const formData = new FormData();
  formData.set("email", "owner@thethatelecom.co.za");
  formData.set("password", "a-correct-password");
  return formData;
}

describe("signInErrorMessage", () => {
  it("says incorrect email or password only when the credentials were rejected", () => {
    expect(signInErrorMessage(new AuthApiError("Invalid login credentials", 400, "invalid_credentials"))).toBe(SIGN_IN_WRONG_CREDENTIALS);
    expect(signInErrorMessage(new AuthApiError("Email not confirmed", 400, "email_not_confirmed"))).toBe(SIGN_IN_WRONG_CREDENTIALS);
    expect(signInErrorMessage({ status: 422 })).toBe(SIGN_IN_WRONG_CREDENTIALS);
  });

  it("says the service is unreachable for a network failure, a server error or a paused project", () => {
    expect(signInErrorMessage(new AuthRetryableFetchError("fetch failed", 0))).toBe(SIGN_IN_UNAVAILABLE);
    expect(signInErrorMessage(new AuthUnknownError("Unexpected", new Error("boom")))).toBe(SIGN_IN_UNAVAILABLE);
    expect(signInErrorMessage(new AuthApiError("Service unavailable", 503, "unexpected_failure"))).toBe(SIGN_IN_UNAVAILABLE);
    expect(signInErrorMessage(new AuthApiError("Project paused", 540, undefined))).toBe(SIGN_IN_UNAVAILABLE);
    expect(signInErrorMessage({ name: "AuthApiError" })).toBe(SIGN_IN_UNAVAILABLE);
  });

  it("asks people to wait when they are rate limited", () => {
    expect(signInErrorMessage(new AuthApiError("Too many requests", 429, "over_request_rate_limit"))).toBe(SIGN_IN_RATE_LIMITED);
    expect(signInErrorMessage({ status: 429 })).toBe(SIGN_IN_RATE_LIMITED);
  });

  it("keeps the old message when there is no detail to go on", () => {
    expect(signInErrorMessage(null)).toBe(SIGN_IN_WRONG_CREDENTIALS);
    expect(signInErrorMessage(undefined)).toBe(SIGN_IN_WRONG_CREDENTIALS);
  });

  it("never tells someone with an unreachable service that their password is wrong", () => {
    expect(SIGN_IN_UNAVAILABLE).not.toMatch(/incorrect/i);
    expect(SIGN_IN_UNAVAILABLE).toMatch(/not a wrong password/i);
  });
});

describe("loginAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports wrong credentials as before", async () => {
    signInWithPassword.mockResolvedValue({ data: {}, error: new AuthApiError("Invalid login credentials", 400, "invalid_credentials") });
    expect(await loginAction({}, loginForm())).toEqual({ error: SIGN_IN_WRONG_CREDENTIALS });
  });

  it("reports an unreachable database (a paused project) as that, not as a wrong password", async () => {
    signInWithPassword.mockResolvedValue({ data: {}, error: new AuthRetryableFetchError("fetch failed", 0) });
    expect(await loginAction({}, loginForm())).toEqual({ error: SIGN_IN_UNAVAILABLE });

    signInWithPassword.mockResolvedValue({ data: {}, error: new AuthApiError("Project paused", 540, undefined) });
    expect(await loginAction({}, loginForm())).toEqual({ error: SIGN_IN_UNAVAILABLE });
  });

  it("treats an exception from the sign-in call as the service being unreachable", async () => {
    signInWithPassword.mockRejectedValue(new TypeError("fetch failed"));
    expect(await loginAction({}, loginForm())).toEqual({ error: SIGN_IN_UNAVAILABLE });
  });

  it("still signs in, audits and redirects when the credentials are good", async () => {
    signInWithPassword.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
    await expect(loginAction({}, loginForm())).rejects.toThrow("NEXT_REDIRECT /dashboard");
    expect(recordAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "user.login", userId: "user-1" }));
  });
});
