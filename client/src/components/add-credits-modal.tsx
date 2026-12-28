import { Choice } from "@/components/ui/choice";
import { FormField } from "@/components/ui/form-field";
import { MoneyInput } from "@/components/ui/money-input";
import { Spinner } from "@/components/ui/spinner";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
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
import type { CreditsResponse } from "@shared/schema";

interface AddCreditsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialAmount?: number;
}

export function AddCreditsModal({ open, onOpenChange, initialAmount = 10 }: AddCreditsModalProps) {
  const { toast } = useToast();
  const { t } = useTranslation();
  const [customAmount, setCustomAmount] = useState(String(initialAmount));
  const { data, isError, refetch } = useQuery<CreditsResponse>({
    queryKey: ["/api/credits"],
    staleTime: 0,
    enabled: open,
  });

  const purchaseMutation = useMutation({
    mutationFn: async (amountMicros: number) => {
      const res = await apiRequest("POST", "/api/credits/purchase", { amountMicros });
      return res.json() as Promise<{ url: string }>;
    },
    onSuccess: ({ url }) => {
      onOpenChange(false);
      window.location.href = url;
    },
    onError: (error: Error) => {
      toast({ title: t("Purchase failed"), description: error.message, variant: "destructive" });
    },
  });

  const presets = [10, 25, 50, 100, 250];
  const currentBalance = data?.credits?.balance_micros;
  const amountMicros = Math.round(Number(customAmount.replace(",", ".")) * 1_000_000);
  const valid = /^\d+(?:[.,]\d{1,2})?$/.test(customAmount) && Number.isSafeInteger(amountMicros) && amountMicros >= 10_000_000;

  useEffect(() => {
    setCustomAmount(String(initialAmount));
  }, [initialAmount, open]);

  return (
    <Dialog open={open} onOpenChange={next => { if (!purchaseMutation.isPending) onOpenChange(next); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Add Credits")}</DialogTitle>
          <DialogDescription>
            {t("Current balance")}: {currentBalance == null ? "—" : `$${(currentBalance / 1_000_000).toFixed(2)}`}
            {isError && <Button variant="ghost" onClick={() => void refetch()}>{t("Retry")}</Button>}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-5 gap-2">
          {presets.map((amount) => (
            <Choice key={amount} selected={Number(customAmount) === amount} onClick={() => setCustomAmount(String(amount))}
              disabled={purchaseMutation.isPending} className="px-1 text-center font-medium tabular-nums">${amount}</Choice>
          ))}
        </div>
        <FormField label={t("Custom Amount")} htmlFor="custom-credit-amount">
          <MoneyInput id="custom-credit-amount" disabled={purchaseMutation.isPending} min={10} value={customAmount} onChange={(event) => setCustomAmount(event.target.value)} />
        </FormField>
        <Button className="w-full" disabled={purchaseMutation.isPending || !valid || isError || !data}
          onClick={() => purchaseMutation.mutate(amountMicros)}>
          {purchaseMutation.isPending && <Spinner />}
          {t("Continue to Stripe")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
