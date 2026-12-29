import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { GoogleButton, OrDivider } from "@/components/google-button";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { PhoneInput } from "@/components/ui/phone-input";
import { Spinner } from "@/components/ui/spinner";
import { useTranslation } from "@/hooks/useTranslation";
import {
  cancelPhoneCode, confirmPhoneCode, finishGoogleRedirect, googleRedirectPending, identityErrorMessage, prepareGooglePopup,
  sendPhoneCode, type FirebaseConfig,
} from "@/lib/identity/google";
import { sessionChanged } from "@/lib/identity/session";
import { defaultCountry, phoneToE164, type PhoneValue } from "@/lib/phone";

const RESEND_SECONDS = 30;

interface Props {
  config: FirebaseConfig;
  /** "link" adds the phone or Google account to the person already signed in. */
  purpose?: "login" | "link";
  methods?: Array<"phone" | "google">;
  onDone: () => void;
  /** True while a verified phone or Google account is opening the session; false again on failure. */
  onFinishing?: (finishing: boolean) => void;
}

export function IdentitySignIn({ config, purpose = "login", methods = ["phone", "google"], onDone, onFinishing }: Props) {
  const { t, language } = useTranslation();
  const [step, setStep] = useState<"start" | "code">("start");
  const [phone, setPhone] = useState<PhoneValue>(() => ({ country: defaultCountry(language, navigator.languages), number: "" }));
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"phone" | "google" | null>(null);
  const [error, setError] = useState("");
  const [wait, setWait] = useState(0);
  const resendAt = useRef(0);
  const running = useRef(false);
  const [openGoogle, setOpenGoogle] = useState<(() => Promise<string>) | null>(null);
  const mounted = useRef(true);
  const withGoogle = methods.includes("google");

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelPhoneCode();
    };
  }, []);

  useEffect(() => {
    if (!withGoogle) return;
    // Only the sign-in window falls back to a redirect: linking in Settings keeps the popup.
    prepareGooglePopup(config, { redirect: purpose === "login" })
      .then((open) => { if (mounted.current) setOpenGoogle(() => open); })
      .catch((reason) => { if (mounted.current) setError(identityErrorMessage(reason)); });
  }, [config, withGoogle, purpose]);

  useEffect(() => {
    if (purpose !== "login" || !googleRedirectPending()) return;
    void run("google", async () => {
      onFinishing?.(true);
      let idToken: string | null;
      try {
        idToken = await finishGoogleRedirect(config);
      } catch (reason) {
        onFinishing?.(false);
        throw reason;
      }
      if (!idToken) {
        onFinishing?.(false);
        throw { code: "google_redirect_empty" };
      }
      await exchange(idToken);
    });
    // Runs once, on the visit that returns from Google.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (wait <= 0) return;
    const update = () => setWait(Math.max(0, Math.ceil((resendAt.current - Date.now()) / 1000)));
    const timer = window.setInterval(update, 1000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [wait]);

  async function run(kind: "phone" | "google", action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(kind);
    setError("");
    try {
      await action();
    } catch (reason) {
      if (mounted.current) setError(identityErrorMessage(reason));
    } finally {
      running.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  async function exchange(idToken: string) {
    onFinishing?.(true);
    try {
      const response = await fetch("/api/auth/identity", {
        signal: AbortSignal.timeout(30_000),
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken, purpose }),
      });
      if (!response.ok) throw await response.json().catch(() => null);
      await sessionChanged();
    } catch (reason) {
      onFinishing?.(false);
      throw reason;
    }
    onDone();
  }

  /** From the moment Google opens (or the code is sent) the app shows its loading screen; back on failure. */
  async function verified(get: () => Promise<string>) {
    onFinishing?.(true);
    let idToken: string;
    try {
      idToken = await get();
    } catch (reason) {
      onFinishing?.(false);
      throw reason;
    }
    await exchange(idToken);
  }

  async function sendCode() {
    const number = phoneToE164(phone);
    if (!number) throw { code: "auth/invalid-phone-number" };
    await sendPhoneCode(config, number);
    if (!mounted.current) return;
    setSentTo(number);
    setCode("");
    resendAt.current = Date.now() + RESEND_SECONDS * 1000;
    setWait(RESEND_SECONDS);
    setStep("code");
  }

  function submitCode(value: string) {
    void run("phone", async () => {
      try {
        await verified(() => confirmPhoneCode(sentTo, value));
      } catch (reason) {
        if (mounted.current) setCode("");
        throw reason;
      }
    });
  }

  function restart() {
    cancelPhoneCode();
    setStep("start");
    setCode("");
    setError("");
  }

  const alert = error && <p role="alert" className="text-sm text-destructive" data-testid="identity-error">{t(error)}</p>;

  if (step === "code") {
    return (
      <form
        className="space-y-field"
        onSubmit={(event) => {
          event.preventDefault();
          if (code.length === 6) submitCode(code);
        }}
      >
        <div className="space-y-1">
          <h3 className="section-title">{t("Enter the code")}</h3>
          <p className="text-sm text-muted-foreground">
            {t("We texted a 6-digit code to")} <span className="font-medium text-foreground">{sentTo}</span>
          </p>
        </div>
        <InputOTP
          maxLength={6}
          value={code}
          onChange={setCode}
          onComplete={submitCode}
          autoFocus
          autoComplete="one-time-code"
          aria-label={t("Code")}
          data-testid="input-identity-code"
        >
          <InputOTPGroup className="w-full">
            {[0, 1, 2, 3, 4, 5].map((index) => <InputOTPSlot key={index} index={index} className="h-14 w-auto flex-1 text-xl" />)}
          </InputOTPGroup>
        </InputOTP>
        {alert}
        <div className="space-y-2">
          <Button type="submit" size="lg" className="w-full" disabled={!!busy || code.length !== 6}>
            {busy && <Spinner />}{t("Continue")}
          </Button>
          <div className="flex justify-between gap-2 text-muted-foreground">
            <Button type="button" variant="ghost" onClick={restart} disabled={!!busy}><ArrowLeft aria-hidden="true" />{t("Back")}</Button>
            <Button type="button" variant="ghost" className="tabular-nums" disabled={!!busy || wait > 0} onClick={() => void run("phone", sendCode)}>
              {t("Send a new code")}{wait > 0 && ` (${wait}s)`}
            </Button>
          </div>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-field">
      {methods.includes("phone") && (
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            void run("phone", sendCode);
          }}
        >
          <FormField label={t("Phone number")} htmlFor="identity-phone">
            <PhoneInput id="identity-phone" value={phone} onChange={setPhone} disabled={!!busy} autoFocus data-testid="input-identity-phone" />
          </FormField>
          <Button type="submit" size="lg" className="w-full" disabled={!!busy || !phoneToE164(phone)} data-testid="button-identity-send">
            {busy === "phone" && <Spinner />}{t("Send code")}
          </Button>
        </form>
      )}
      {methods.length === 2 && <OrDivider />}
      {withGoogle && (
        <GoogleButton
          pending={busy === "google"}
          disabled={!!busy || !openGoogle}
          onClick={() => void run("google", () => verified(openGoogle!))}
          data-testid="button-identity-google"
        />
      )}
      {alert}
    </div>
  );
}
