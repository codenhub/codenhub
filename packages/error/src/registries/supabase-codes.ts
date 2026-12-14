import type { ErrorFeedback } from "../types";
import { DEVELOPER_FAULT_MESSAGE } from "./messages";
import { feedback, sessionEnded } from "./supabase-feedback";

const auth = (key: string, message: string) => feedback("supabase.auth", key, message);
const database = (key: string, message: string) => feedback("supabase.database", key, message);

const INTERRUPTED_MESSAGE =
  "We couldn't finish signing you in because the sign-in attempt expired or was interrupted. Start again.";
const signInInterrupted = () => auth("signInInterrupted", INTERRUPTED_MESSAGE);
const methodUnavailable = () =>
  auth("methodUnavailable", "This sign-in method isn't available. Choose a different way to sign in.");

/**
 * Raw code mapping definitions for common Supabase service errors.
 *
 * Includes the Supabase Auth codes a person using the application can run into and act on, and
 * selected Postgres database codes. Auth codes that only a developer can resolve, such as
 * `bad_jwt` or the `hook_*` and `saml_*` families, are left out. The Auth codes follow the list
 * Supabase publishes at https://supabase.com/docs/guides/auth/debugging/error-codes, plus
 * `pkce_code_verifier_not_found`, which the Supabase Auth client raises itself.
 */
export const supabaseErrorCodes: Readonly<Record<string, Readonly<ErrorFeedback>>> = Object.freeze({
  invalid_credentials: auth(
    "invalidCredentials",
    "We couldn't sign you in. The email or password is incorrect. Check them and try again.",
  ),
  email_not_confirmed: auth(
    "emailNotConfirmed",
    "We couldn't sign you in because your email address isn't confirmed yet. Open the confirmation link we sent you, then try again.",
  ),
  phone_not_confirmed: auth(
    "phoneNotConfirmed",
    "We couldn't sign you in because your phone number isn't confirmed yet. Enter the code we sent you, then try again.",
  ),
  user_already_exists: auth(
    "userAlreadyExists",
    "We couldn't create the account because one already exists with these details. Sign in instead.",
  ),
  email_exists: auth(
    "emailExists",
    "This email address is already in use. Sign in with it, or use a different email address.",
  ),
  phone_exists: auth(
    "phoneExists",
    "This phone number is already in use. Sign in with it, or use a different phone number.",
  ),
  signup_disabled: auth(
    "signupDisabled",
    "New accounts can't be created right now. If you already have an account, sign in instead.",
  ),
  provider_disabled: methodUnavailable(),
  email_provider_disabled: methodUnavailable(),
  phone_provider_disabled: methodUnavailable(),
  otp_disabled: methodUnavailable(),
  provider_email_needs_verification: auth(
    "providerEmailNeedsVerification",
    "We sent you an email to verify your address. Open the link in it to finish signing in.",
  ),
  otp_expired: auth(
    "otpExpired",
    "This code or link has expired or was already used. Request a new one and try again.",
  ),
  invite_not_found: auth(
    "inviteNotFound",
    "This invitation has expired or was already used. Ask for a new invitation.",
  ),
  weak_password: auth(
    "weakPassword",
    "This password isn't strong enough. Choose a longer password that is harder to guess.",
  ),
  same_password: auth("samePassword", "The new password is the same as your current one. Choose a different password."),
  email_address_invalid: auth(
    "emailAddressInvalid",
    "This email address can't be used. Check it for mistakes, or use a different one.",
  ),
  validation_failed: auth(
    "validationFailed",
    "Some of the details you entered aren't in the expected format. Check them and try again.",
  ),
  captcha_failed: auth("captchaFailed", "We couldn't confirm the verification challenge. Complete it again and retry."),
  user_banned: auth(
    "userBanned",
    "This account has been suspended, so you can't sign in. Contact support if you think this is a mistake.",
  ),
  user_not_found: auth(
    "userNotFound",
    "We couldn't find this account. It may have been deleted. Sign in again or create a new account.",
  ),
  session_expired: sessionEnded(),
  session_not_found: sessionEnded(),
  refresh_token_not_found: sessionEnded(),
  refresh_token_already_used: sessionEnded(),
  reauthentication_needed: auth(
    "reauthenticationNeeded",
    "For your security, confirm it's you before making this change. Sign in again, then retry.",
  ),
  reauthentication_not_valid: auth(
    "reauthenticationNotValid",
    "The confirmation code is incorrect. Check it and try again, or request a new one.",
  ),
  mfa_verification_failed: auth(
    "mfaVerificationFailed",
    "The verification code is incorrect. Check your authenticator and enter the current code.",
  ),
  mfa_challenge_expired: auth(
    "mfaChallengeExpired",
    "The verification step took too long and expired. Start it again and enter the code promptly.",
  ),
  insufficient_aal: auth(
    "insufficientAal",
    "This needs an extra verification step. Complete two-step verification, then try again.",
  ),
  flow_state_expired: signInInterrupted(),
  flow_state_not_found: signInInterrupted(),
  bad_oauth_callback: signInInterrupted(),
  // Raised by the Supabase client, not the server, for a sign-in link opened in a different
  // browser from the one that started it.
  pkce_code_verifier_not_found: signInInterrupted(),
  bad_oauth_state: auth("badOAuthState", INTERRUPTED_MESSAGE),
  sms_send_failed: auth("smsSendFailed", "We couldn't send the text message. Check the phone number and try again."),
  over_sms_send_rate_limit: auth(
    "overSmsSendRateLimit",
    "We've sent too many text messages to this number. Wait a few minutes before requesting another.",
  ),
  over_email_send_rate_limit: auth(
    "overEmailSendRateLimit",
    "We've sent too many emails to this address. Wait a few minutes before requesting another.",
  ),
  over_request_rate_limit: auth(
    "overRequestRateLimit",
    "Too many attempts were made in a short time. Wait a few minutes, then try again.",
  ),
  request_timeout: auth(
    "requestTimeout",
    "This took too long to complete. Check whether it went through before trying again.",
  ),
  unexpected_failure: auth("unexpectedFailure", DEVELOPER_FAULT_MESSAGE),
  "23505": database(
    "uniqueViolation",
    "This couldn't be saved because an entry with the same value already exists. Change it and try again.",
  ),
  "23503": database(
    "foreignKeyViolation",
    "This couldn't be completed because it's linked to other data that is missing or still in use. Check the items it refers to, then try again.",
  ),
  "23502": database(
    "notNullViolation",
    "This couldn't be saved because a required field is empty. Fill in every required field and try again.",
  ),
  "42P01": database("undefinedTable", DEVELOPER_FAULT_MESSAGE),
  "42703": database("undefinedColumn", DEVELOPER_FAULT_MESSAGE),
  "57014": database("timeout", "This took too long and was stopped before it finished. Try again in a moment."),
});
