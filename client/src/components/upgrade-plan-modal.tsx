import { Spinner } from "@/components/ui/spinner";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Check } from "lucide-react";

interface UpgradePlanModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function UpgradePlanModal({ open, onOpenChange }: UpgradePlanModalProps) {
  const { toast } = useToast();
  const { t } = useTranslation();

  const subscribeMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/billing/subscribe", {});
      return res.json() as Promise<{ url: string }>;
    },
    onSuccess: ({ url }) => {
      onOpenChange(false);
      window.location.href = url;
    },
    onError: (error: Error) => {
      toast({
        title: t("Subscription failed"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  return (
    <Dialog open={open} onOpenChange={next => { if (!subscribeMutation.isPending) onOpenChange(next); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Upgrade to Core")}</DialogTitle>
          <DialogDescription>
            {t("Your free generation has been used. Upgrade to the Core plan to unlock unlimited creations.")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 rounded-xl border p-5">
          <p className="font-display text-3xl font-bold tracking-tight">
            $9.90<span className="font-sans text-sm font-normal tracking-normal text-muted-foreground"> / {t("month")}</span>
          </p>
          <ul className="space-y-2.5 text-sm">
            {["$10.00 in included credits per month", "AI image & video generation", "Overage billing (pay only for what you use)", "Spending controls & usage alerts"].map((feature) => (
              <li key={feature} className="flex items-center gap-2.5"><Check aria-hidden="true" className="size-4 shrink-0 text-success" />{t(feature)}</li>
            ))}
          </ul>
        </div>
        <Button onClick={() => subscribeMutation.mutate()} disabled={subscribeMutation.isPending} className="w-full">
          {subscribeMutation.isPending && <Spinner />}
          {t("Subscribe to Core")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
