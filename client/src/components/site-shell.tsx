import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { Link } from "wouter";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { LanguageToggle } from "@/components/ui/LanguageToggle";
import { useTranslation } from "@/hooks/useTranslation";
import { useAppName, useAppSettings } from "@/lib/app-settings";
import { useAuthDialog } from "@/lib/auth-dialog";
import { cn } from "@/lib/utils";

const column = "mx-auto w-full max-w-6xl px-6";

function LegalLink({ kind, className }: { kind: "terms" | "privacy"; className?: string }) {
  const { t } = useTranslation();
  const { settings } = useAppSettings();
  const href = (kind === "terms" ? settings?.terms_url : settings?.privacy_url) || `/${kind}`;
  const external = /^https?:\/\//i.test(href);
  return (
    <a href={href} target={external ? "_blank" : undefined} rel={external ? "noreferrer noopener" : undefined}
      className={cn("rounded-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", className)}>
      {t(kind === "terms" ? "Terms of Service" : "Privacy Policy")}
    </a>
  );
}

export function LegalNotice() {
  const { t } = useTranslation();
  return (
    <p className="text-center text-xs text-muted-foreground">
      {t("By continuing, you agree to our")} <LegalLink kind="terms" className="underline underline-offset-2" /> {t("and")}{" "}
      <LegalLink kind="privacy" className="underline underline-offset-2" />.
    </p>
  );
}

export function StartButton({ size, testId }: { size?: "lg"; testId: string }) {
  const { t } = useTranslation();
  const { openDialog } = useAuthDialog();
  return (
    <Button size={size} onClick={() => openDialog("signup", "/dashboard")} data-testid={testId}>
      {t("Start")}<ArrowRight aria-hidden="true" />
    </Button>
  );
}

/** Header and footer of every public page. */
export function SiteShell({ children, testId }: { children: ReactNode; testId?: string }) {
  const { t } = useTranslation();
  const appName = useAppName();
  return (
    <div className="flex min-h-screen flex-col bg-background" data-testid={testId}>
      <header className="sticky top-0 z-40 bg-background/85 backdrop-blur-md">
        <div className={cn(column, "flex h-16 items-center justify-between gap-4")}>
          <Link href="/" className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"><Logo /></Link>
          <div className="flex items-center gap-3">
            <LanguageToggle />
            <StartButton testId="nav-signup" />
          </div>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t">
        <div className={cn(column, "flex flex-col items-center gap-x-6 gap-y-5 py-10 text-sm text-muted-foreground sm:flex-row")}>
          <Logo className="h-6" />
          <p className="sm:mr-auto">&copy; {new Date().getFullYear()} {appName || t("This Service")}. {t("All rights reserved.")}</p>
          <div className="flex gap-6"><LegalLink kind="privacy" /><LegalLink kind="terms" /></div>
        </div>
      </footer>
    </div>
  );
}

/** A block of a public page: its title on the left, its content on the right. */
export function SiteSection({ id, title, description, children }: { id?: string; title: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-16 border-t">
      <div className={cn(column, "grid gap-x-16 gap-y-group py-16 md:py-24 lg:grid-cols-[2fr_3fr]")}>
        <div className="space-y-4 lg:sticky lg:top-28 lg:self-start">
          <h2 className="font-display text-4xl font-extrabold leading-none tracking-tight">{title}</h2>
          {description && <p className="text-lg text-muted-foreground">{description}</p>}
        </div>
        {children}
      </div>
    </section>
  );
}
