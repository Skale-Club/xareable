import { lazy, Suspense, useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Logo } from "@/components/logo";
import { PageLoader } from "@/components/page-loader";
import { PasswordSignIn } from "@/components/password-sign-in";
import { LegalNotice } from "@/components/site-shell";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { LoadingState } from "@/components/ui/spinner";
import { useLandingContent } from "@/hooks/use-landing-content";
import { useTranslation } from "@/hooks/useTranslation";
import { captureAffiliateRefFromCurrentUrl } from "@/lib/affiliate-ref";
import { useAuthDialog } from "@/lib/auth-dialog";
import { identityConfig } from "@/lib/supabase";

const IdentitySignIn = lazy(() => import("@/components/identity-sign-in").then((module) => ({ default: module.IdentitySignIn })));

export function AuthDialog() {
  const { isOpen, initialTab, redirectPath, closeDialog } = useAuthDialog();
  const { t } = useTranslation();
  const [, setLocation] = useLocation();
  const { content, settings } = useLandingContent();
  const identity = isOpen ? identityConfig() : null;
  // Google or the code already said yes: show the app loading, not the window, while the session opens.
  const [finishing, setFinishing] = useState(false);

  useEffect(() => { if (isOpen) captureAffiliateRefFromCurrentUrl(); }, [isOpen]);

  function done() {
    setFinishing(false);
    closeDialog();
    setLocation(redirectPath);
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && !finishing && closeDialog()}>
      {finishing && <div className="fixed inset-0 z-[60] flex bg-background"><PageLoader /></div>}
      <DialogContent className="max-w-md" aria-describedby={undefined} data-testid="auth-dialog">
        <DialogTitle className="sr-only">{t("Sign In")}</DialogTitle>
        <div className="space-y-3 pt-2 text-center">
          <div className="flex items-center justify-center gap-2">
            <img src={content?.icon_url || settings?.favicon_url || "/pwa/icon-192.png"} alt="" className="size-8 rounded-sm object-contain" data-testid="auth-dialog-favicon" />
            <Logo className="h-6" />
          </div>
          <p className="text-sm text-muted-foreground">{t("AI-powered social media content creation")}</p>
        </div>
        {identity ? (
          <Suspense fallback={<LoadingState />}><IdentitySignIn config={identity} onDone={done} onFinishing={setFinishing} /></Suspense>
        ) : (
          <PasswordSignIn initialView={initialTab} redirectPath={redirectPath} onDone={done} />
        )}
        <LegalNotice />
      </DialogContent>
    </Dialog>
  );
}
