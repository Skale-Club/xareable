import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Label } from "@/components/ui/label";
import { useTranslation } from "@/hooks/useTranslation";
import {
  cancelPhoneCode, confirmPhoneCode, identityErrorMessage, prepareGooglePopup, sendPhoneCode, type FirebaseConfig,
} from "@/lib/identity/google";
import { sessionChanged } from "@/lib/identity/session";

const GOOGLE_FAVICON_URL = "https://upload.wikimedia.org/wikipedia/commons/3/3c/Google_Favicon_2025.svg";
const RESEND_SECONDS = 30;

/** Reads "+55 11 98888-7777" as typed; a number without a country code gets the one of the language. */
export function toE164(value: string, language: string): string | null {
  const digits = value.replace(/\D/g, "");
  const full = value.trim().startsWith("+") ? digits : `${language === "pt" ? "55" : "1"}${digits}`;
  return digits.length >= 8 && /^[1-9]\d{7,14}$/.test(full) ? `+${full}` : null;
}

interface Props {
  config: FirebaseConfig;
  /** "link" adds the phone or Google account to the person already signed in. */
  purpose?: "login" | "link";
  methods?: Array<"phone" | "google">;
  onDone: () => void;
}

export function IdentitySignIn({ config, purpose = "login", methods = ["phone", "google"], onDone }: Props) {
  const { t, language } = useTranslation();
  const [step, setStep] = useState<"start" | "code">("start");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"phone" | "google" | null>(null);
  const [error, setError] = useState("");
  const [wait, setWait] = useState(0);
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
    prepareGooglePopup(config)
      .then((open) => { if (mounted.current) setOpenGoogle(() => open); })
      .catch((reason) => { if (mounted.current) setError(identityErrorMessage(reason)); });
  }, [config, withGoogle]);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setWait(wait - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  async function run(kind: "phone" | "google", action: () => Promise<void>) {
    if (busy) return;
    setBusy(kind);
    setError("");
    try {
      await action();
    } catch (reason) {
      if (mounted.current) setError(identityErrorMessage(reason));
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  async function exchange(idToken: string) {
    const response = await fetch("/api/auth/identity", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken, purpose }),
    });
    if (!response.ok) throw await response.json().catch(() => null);
    await sessionChanged();
    onDone();
  }

  async function sendCode() {
    const number = toE164(phone, language);
    if (!number) throw { code: "auth/invalid-phone-number" };
    await sendPhoneCode(config, number);
    if (!mounted.current) return;
    setPhone(number);
    setCode("");
    setWait(RESEND_SECONDS);
    setStep("code");
  }

  function submitCode(value: string) {
    void run("phone", async () => {
      try {
        await exchange(await confirmPhoneCode(phone, value));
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

  const spinner = <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden />;
  const alert = error ? (
    <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" data-testid="identity-error">
      {t(error)}
    </p>
  ) : null;
  if (step === "code") {
    return (
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (code.length === 6) submitCode(code);
        }}
      >
        <div>
          <h3 className="text-lg font-semibold mb-1">{t("Enter the code")}</h3>
          <p className="text-sm text-muted-foreground">
            {t("We texted a 6-digit code to")} <span className="font-medium text-foreground">{phone}</span>
          </p>
        </div>
        {alert}
        <InputOTP
          maxLength={6}
          value={code}
          onChange={setCode}
          onComplete={submitCode}
          autoFocus
          autoComplete="one-time-code"
          aria-label={t("Code")}
          containerClassName="justify-center"
          data-testid="input-identity-code"
        >
          <InputOTPGroup>
            {[0, 1, 2, 3, 4, 5].map((index) => <InputOTPSlot key={index} index={index} className="h-12 w-11 text-lg" />)}
          </InputOTPGroup>
        </InputOTP>
        <Button type="submit" className="w-full" disabled={!!busy || code.length !== 6}>
          {busy && spinner}
          {t("Continue")}
        </Button>
        <Button type="button" variant="ghost" className="w-full" disabled={!!busy || wait > 0} onClick={() => void run("phone", sendCode)}>
          {wait > 0 ? `${t("Send a new code")} (${wait}s)` : t("Send a new code")}
        </Button>
        <Button type="button" variant="ghost" className="w-full" onClick={restart} disabled={!!busy}>
          <ArrowLeft className="w-4 h-4 mr-2" aria-hidden />
          {t("Back")}
        </Button>
      </form>
    );
  }

  return (
    <div className="space-y-4">
      {purpose === "login" && (
        <div>
          <h3 className="text-lg font-semibold mb-1">{t("Continue to Xareable")}</h3>
          <p className="text-sm text-muted-foreground">{t("Use your phone or Google. No password needed.")}</p>
        </div>
      )}
      {alert}
      {methods.includes("phone") && (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run("phone", sendCode);
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="identity-phone">{t("Phone number")}</Label>
            <Input
              id="identity-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder={language === "pt" ? "+55 11 98888-7777" : "+1 555 123 4567"}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              disabled={!!busy}
              data-testid="input-identity-phone"
            />
          </div>
          <Button type="submit" className="w-full" disabled={!!busy || !phone.trim()} data-testid="button-identity-send">
            {busy === "phone" && spinner}
            {t("Send code")}
          </Button>
        </form>
      )}
      {methods.length === 2 && (
        <div className="relative my-2">
          <div className="absolute inset-0 flex items-center"><span className="w-full border-t" /></div>
          <div className="relative flex justify-center text-xs uppercase">
            <span className="bg-background px-2 text-muted-foreground">{t("or")}</span>
          </div>
        </div>
      )}
      {withGoogle && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={!!busy || !openGoogle}
          onClick={() => void run("google", async () => exchange(await openGoogle!()))}
          data-testid="button-identity-google"
        >
          {busy === "google" ? spinner : <img src={GOOGLE_FAVICON_URL} alt="" className="w-4 h-4 mr-2 object-contain" />}
          {t("Continue with Google")}
        </Button>
      )}
      {purpose === "login" && (
        <p className="text-center text-xs text-muted-foreground">
          {t("Already used Xareable with an email? Continue with Google using that same email.")}
        </p>
      )}
    </div>
  );
}
