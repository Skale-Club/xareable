import { useEffect, useState, type FormEvent } from "react";
import { GoogleButton, OrDivider } from "@/components/google-button";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/choice";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { getStoredAffiliateRef } from "@/lib/affiliate-ref";
import type { AuthDialogTab } from "@/lib/auth-dialog";
import { clearMcpGoogleReturn, rememberMcpGoogleReturn } from "@/lib/mcp-google-return";
import { supabase } from "@/lib/supabase";

type View = AuthDialogTab | "forgot";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const headings = {
  forgot: ["Forgot your password?", "Enter your email and we will send a password reset link."],
  reset: ["Reset your password", "Enter your new password to continue."],
} as const;
const submitLabels: Record<View, string> = {
  signin: "Sign In", signup: "Create Account", forgot: "Send reset link", reset: "Update password",
};

function isRecoveryLink() {
  return new URLSearchParams(window.location.hash.slice(1)).get("type") === "recovery";
}

/** Email and password, used while `AUTH_PROVIDER` is not `google`. */
export function PasswordSignIn({ initialView, redirectPath, onDone }: { initialView: AuthDialogTab; redirectPath: string; onDone: () => void }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [view, setView] = useState<View>(() => (isRecoveryLink() ? "reset" : initialView));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"form" | "google" | null>(null);
  const choosesPassword = view === "signup" || view === "reset";

  useEffect(() => {
    const { data: { subscription } } = supabase().auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") show("reset");
    });
    return () => subscription.unsubscribe();
  }, []);

  function show(next: View) {
    setView(next);
    setPassword("");
    setConfirmation("");
    setError("");
  }

  async function send() {
    const { auth } = supabase();
    const address = email.trim().toLowerCase();
    if (view !== "reset" && !EMAIL_REGEX.test(address)) return t("Please enter a valid email");
    if (choosesPassword && password.length < 6) return t("Password must be at least 6 characters");
    if (choosesPassword && password !== confirmation) return t("Passwords do not match");
    if (view === "signin" && !password) return t("Please fill in all fields");

    if (view === "signin") {
      const { error } = await auth.signInWithPassword({ email: address, password });
      if (error) return error.message;
      onDone();
    } else if (view === "signup") {
      const { data, error } = await auth.signUp({ email: address, password, options: { emailRedirectTo: `${window.location.origin}/login` } });
      if (error) return error.message;
      if (data.session) {
        toast({ title: t("Account created!"), description: t("You are now signed in.") });
        onDone();
      } else {
        toast({ title: t("Check your email"), description: t("We sent a confirmation link to finish your account setup.") });
        show("signin");
      }
    } else if (view === "forgot") {
      const { error } = await auth.resetPasswordForEmail(address, { redirectTo: `${window.location.origin}/login?tab=reset` });
      if (error) return error.message;
      toast({ title: t("Reset link sent"), description: t("If this email exists, you will receive instructions in a few minutes.") });
      show("signin");
    } else {
      const { data: { session } } = await auth.getSession();
      if (!session) return `${t("Recovery link expired")}. ${t("Request another password reset email and use the latest link.")}`;
      const { error } = await auth.updateUser({ password });
      if (error) return error.message;
      toast({ title: t("Password updated"), description: t("Your password was changed successfully.") });
      onDone();
    }
    return "";
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy("form");
    setError("");
    try {
      setError(await send());
    } finally {
      setBusy(null);
    }
  }

  async function signInWithGoogle() {
    setBusy("google");
    setError("");
    const ref = getStoredAffiliateRef();
    const mcpReturn = rememberMcpGoogleReturn(redirectPath);
    const redirectTo = new URL(`${window.location.origin}${mcpReturn ? "/" : redirectPath}`);
    if (ref) redirectTo.searchParams.set("ref", ref);
    const { error } = await supabase().auth.signInWithOAuth({ provider: "google", options: { redirectTo: redirectTo.toString() } });
    setBusy(null);
    if (error) {
      if (mcpReturn) clearMcpGoogleReturn();
      setError(error.message);
    }
  }

  return (
    <div className="space-y-field">
      {view === "signin" || view === "signup" ? <>
        <SegmentedControl className="flex w-full" label={t("Sign-in")} value={view} onChange={show} options={[
          { value: "signin", label: t("Sign In"), testId: "dialog-tab-signin" },
          { value: "signup", label: t("Sign Up"), testId: "dialog-tab-signup" },
        ]} />
        <GoogleButton pending={busy === "google"} disabled={!!busy} onClick={() => void signInWithGoogle()} />
        <OrDivider />
      </> : (
        <div className="space-y-1">
          <h3 className="section-title">{t(headings[view][0])}</h3>
          <p className="text-sm text-muted-foreground">{t(headings[view][1])}</p>
        </div>
      )}
      <form className="space-y-field" noValidate onSubmit={submit}>
        {view !== "reset" && (
          <FormField label={t("Email")} htmlFor="auth-email">
            <Input id="auth-email" type="email" autoComplete="email" placeholder={t("you@example.com")} value={email} onChange={(event) => setEmail(event.target.value)} />
          </FormField>
        )}
        {view !== "forgot" && (
          <FormField label={t(view === "reset" ? "New password" : "Password")} htmlFor="auth-password">
            <Input id="auth-password" type="password" autoComplete={choosesPassword ? "new-password" : "current-password"}
              placeholder={choosesPassword ? t("At least 6 characters") : undefined} value={password} onChange={(event) => setPassword(event.target.value)} />
          </FormField>
        )}
        {choosesPassword && (
          <FormField label={t(view === "reset" ? "Confirm new password" : "Confirm password")} htmlFor="auth-password-confirm">
            <Input id="auth-password-confirm" type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
          </FormField>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="space-y-2">
          <Button type="submit" size="lg" className="w-full" disabled={!!busy}>{busy === "form" && <Spinner />}{t(submitLabels[view])}</Button>
          {view !== "signup" && (
            <Button type="button" variant="ghost" className="w-full text-muted-foreground" disabled={!!busy} onClick={() => show(view === "signin" ? "forgot" : "signin")}>
              {t(view === "signin" ? "Forgot password?" : "Back to sign in")}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
