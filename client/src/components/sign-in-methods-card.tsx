import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { IdentitySignIn } from "@/components/identity-sign-in";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/20 p-3 text-sm">
      <div className="min-w-0">
        <p className="font-medium">{label}</p>
        <p className="truncate text-xs text-muted-foreground" data-testid={`text-sign-in-${kind}`}>{value || t("Not connected")}</p>
      </div>
      <Button variant="outline" size="sm" disabled={!data} onClick={() => setAdding(kind)} data-testid={`button-sign-in-${kind}`}>
        {action}
      </Button>
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <ShieldCheck className="w-4 h-4" />
          {t("Sign-in")}
        </CardTitle>
        <CardDescription>{t("Connect both, so you can still enter if you lose one of them.")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isError && <p role="alert" className="text-sm text-destructive">{t("Sign-in is temporarily unavailable. Try again.")}</p>}
        {row("phone", t("Phone"), data?.phone, data?.phone ? t("Change") : t("Add"))}
        {row("google", "Google", google, t("Add"))}
      </CardContent>
      <Dialog open={!!adding} onOpenChange={(open) => !open && setAdding(null)}>
        <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{adding === "phone" ? t("Phone") : "Google"}</DialogTitle>
          </DialogHeader>
          {adding && <IdentitySignIn key={adding} config={config} purpose="link" methods={[adding]} onDone={done} />}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
