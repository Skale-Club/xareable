import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";

/** A value to copy: a link, a key or a server address. */
export function CopyField({ id, value, label, testId }: { id?: string; value: string; label?: string; testId?: string }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: t("Select the text to copy it manually."), variant: "destructive" });
    }
  }

  return (
    <div className="flex gap-2">
      <Input id={id} aria-label={label} value={value} readOnly autoComplete="off" spellCheck={false}
        onFocus={event => event.target.select()} data-testid={testId} />
      <Button type="button" variant="outline" onClick={() => void copy()} data-testid={testId && `${testId}-copy`}>
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        <span aria-live="polite">{t(copied ? "Copied" : "Copy")}</span>
      </Button>
    </div>
  );
}
