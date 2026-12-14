export const SIGN_IN_WRONG_CREDENTIALS = "Incorrect email or password.";
export const SIGN_IN_RATE_LIMITED = "Too many sign-in attempts. Please wait a minute and try again.";
export const SIGN_IN_UNAVAILABLE =
  "We can't reach the sign-in service right now, so this is not a wrong password. Please try again in a few minutes. If it keeps happening, the database may be paused or offline.";

/** The parts of a Supabase auth error this needs; the real error has more. */
export interface SignInFailure {
  name?: string;
  status?: number;
  code?: string;
}

/**
 * What to tell someone whose sign-in failed. Only a real rejection of the credentials may say "incorrect email or
 * password": when the database is paused, down or unreachable, Supabase answers with a server or network error, and
 * telling people to retype a correct password sends them down the wrong path (and a password reset cannot work then).
 */
export function signInErrorMessage(error: SignInFailure | null | undefined): string {
  if (!error) return SIGN_IN_WRONG_CREDENTIALS;
  if (error.code === "over_request_rate_limit" || error.status === 429) return SIGN_IN_RATE_LIMITED;

  const networkFailure = error.name === "AuthRetryableFetchError" || error.name === "AuthUnknownError";
  if (networkFailure || !error.status || error.status >= 500) return SIGN_IN_UNAVAILABLE;

  return SIGN_IN_WRONG_CREDENTIALS;
}
