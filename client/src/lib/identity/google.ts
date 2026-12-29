import type { Auth, ConfirmationResult, RecaptchaVerifier } from "firebase/auth";

export interface FirebaseConfig {
  apiKey: string;
  projectId: string;
  authDomain: string;
}

type Sdk = typeof import("firebase/auth");
let initializing: Promise<{ auth: Auth; sdk: Sdk }> | undefined;
let confirmation: { phone: string; result: ConfirmationResult } | undefined;
let captcha: { verifier: RecaptchaVerifier; node: HTMLElement } | undefined;
let generation = 0;

function prepare(config: FirebaseConfig) {
  initializing ??= (async () => {
    const [app, sdk] = await Promise.all([import("firebase/app"), import("firebase/auth")]);
    const auth = sdk.getAuth(app.initializeApp(config, "xareable-auth"));
    // The app's own cookie is the session. Google's sign-in must not leave a second one behind.
    await sdk.setPersistence(auth, sdk.inMemoryPersistence);
    auth.useDeviceLanguage();
    return { auth, sdk };
  })().catch((error) => {
    initializing = undefined;
    throw error;
  });
  return initializing;
}

function clearCaptcha() {
  captcha?.verifier.clear();
  captcha?.node.remove();
  captcha = undefined;
}

export function cancelPhoneCode() {
  generation += 1;
  confirmation = undefined;
  clearCaptcha();
}

export async function sendPhoneCode(config: FirebaseConfig, phone: string) {
  cancelPhoneCode();
  const current = generation;
  const { auth, sdk } = await prepare(config);
  const node = document.body.appendChild(document.createElement("div"));
  const verifier = new sdk.RecaptchaVerifier(auth, node, { size: "invisible" });
  captcha = { verifier, node };
  try {
    const result = await sdk.signInWithPhoneNumber(auth, phone, verifier);
    if (current !== generation) throw new DOMException("Cancelled", "AbortError");
    confirmation = { phone, result };
  } finally {
    if (captcha?.verifier === verifier) clearCaptcha();
  }
}

export async function confirmPhoneCode(phone: string, code: string): Promise<string> {
  if (confirmation?.phone !== phone) throw Object.assign(new Error("Request another code"), { code: "auth/code-expired" });
  return (await confirmation.result.confirm(code)).user.getIdToken(true);
}

const REDIRECT_FLAG = "xareable-google-redirect";

/**
 * Loads the SDK first, so the returned function opens the popup inside the person's click.
 * With `redirect`, a blocked popup (embedded browsers open it as a detached tab) sends the page to
 * Google instead, and finishGoogleRedirect() completes on the way back.
 */
export async function prepareGooglePopup(
  config: FirebaseConfig,
  options: { redirect?: boolean } = {},
): Promise<() => Promise<string>> {
  const { auth, sdk } = await prepare(config);
  const provider = new sdk.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return async () => {
    try {
      return (await sdk.signInWithPopup(auth, provider)).user.getIdToken(true);
    } catch (error) {
      if (!options.redirect || (error as { code?: string } | null)?.code !== "auth/popup-blocked") throw error;
      window.sessionStorage.setItem(REDIRECT_FLAG, "1");
      await sdk.signInWithRedirect(auth, provider);
      return new Promise<string>(() => {}); // the page is leaving
    }
  };
}

/** Whether this visit is the return from a Google redirect started by prepareGooglePopup. */
export function googleRedirectPending(): boolean {
  return window.sessionStorage.getItem(REDIRECT_FLAG) === "1";
}

/** Completes a Google sign-in that fell back to a redirect; null when nothing came back. */
export async function finishGoogleRedirect(config: FirebaseConfig): Promise<string | null> {
  if (!googleRedirectPending()) return null;
  window.sessionStorage.removeItem(REDIRECT_FLAG);
  const { auth, sdk } = await prepare(config);
  const result = await sdk.getRedirectResult(auth);
  return result ? result.user.getIdToken(true) : null;
}

/** English text for an error from Google or from /api/auth; the caller translates it. */
export function identityErrorMessage(error: unknown): string {
  if (error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError")) {
    return "Check your connection and try again.";
  }
  switch ((error as { code?: string } | null)?.code) {
    case "auth/network-request-failed":
      return "Check your connection and try again.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Sign-in was cancelled.";
    case "auth/popup-blocked":
      return "Allow the sign-in popup in your browser and try again.";
    case "google_redirect_empty":
      return "Google sign-in did not finish in this browser. Use your phone number or another browser.";
    case "auth/invalid-phone-number":
      return "Enter a valid phone number, including the country code.";
    case "auth/invalid-verification-code":
      return "That code is incorrect. Check the message and try again.";
    case "auth/code-expired":
    case "auth/session-expired":
    case "invalid_identity":
      return "This verification expired. Start again.";
    case "auth/too-many-requests":
    case "auth/quota-exceeded":
      return "Too many attempts. Wait a few minutes and try again.";
    case "identity_conflict":
      return "This phone or Google account belongs to another account.";
    case "account_recovery_required":
      return "An account with this email was never confirmed. Contact support.";
    case "account_disabled":
      return "This account is unavailable. Contact support.";
    case "reauthentication_required":
      return "For your security, sign out and sign in again before changing your phone.";
    default:
      return "Sign-in is temporarily unavailable. Try again.";
  }
}
