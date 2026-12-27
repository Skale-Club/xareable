import { SettingsSection } from "@/components/ui/settings-panel";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { IdentitySignIn } from "@/components/identity-sign-in";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import type { FirebaseConfig } from "@/lib/identity/google";

interface Methods { phone: string | null; google: Array<string | null> }

export function SignInMethodsCard({ config }: { config: FirebaseConfig }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [adding, setAdding] = useState<"phone" | "google" | null>(null);
  const { data, isError, refetch } = useQuery<Methods>({ queryKey: ["/api/auth/methods"] });
  const google = data?.google.map((email) => email ?? "Google").join(", ");

  function done() {
    setAdding(null);
    void refetch();
    toast({ title: t("Sign-in updated") });
  }

  const row = (kind: "phone" | "google", label: string, value: string | null | undefined, action: string) => (
    <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
      <div className="min-w-0">
        <p className="font-medium">{label}</p>
        <p className="truncate text-muted-foreground" data-testid={`text-sign-in-${kind}`}>{value || t("Not connected")}</p>
      </div>
      <Button variant="outline" size="sm" disabled={!data} onClick={() => setAdding(kind)} data-testid={`button-sign-in-${kind}`}>
        {action}
      </Button>
    </div>
  );

  return (
    <SettingsSection id="sign-in-heading" title={t("Sign-in")} description={t("Connect both, so you can still enter if you lose one of them.")}>
      {isError && <p role="alert" className="text-sm text-destructive">{t("Sign-in is temporarily unavailable. Try again.")}</p>}
      <div className="divide-y divide-card-border rounded-xl border">
        {row("phone", t("Phone"), data?.phone, data?.phone ? t("Change") : t("Add"))}
        {row("google", "Google", google, t("Add"))}
      </div>
      <Dialog open={!!adding} onOpenChange={(open) => !open && setAdding(null)}>
        <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{adding === "phone" ? t("Phone") : "Google"}</DialogTitle>
          </DialogHeader>
          {adding && <IdentitySignIn key={adding} config={config} purpose="link" methods={[adding]} onDone={done} />}
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}
