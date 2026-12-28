import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useTranslation } from "@/hooks/useTranslation";
import { cn } from "@/lib/utils";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Time left before a post is deleted. Appears in the last week. */
export function ExpirationBadge({ expiresAt, className }: { expiresAt: string | null; className?: string }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!expiresAt) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), MINUTE);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  const left = expiresAt ? new Date(expiresAt).getTime() - now : 0;
  if (!(left > 0) || left >= 7 * DAY) return null;

  const text = left >= DAY ? `${Math.floor(left / DAY)}${t("d")}` : left >= HOUR ? `${Math.floor(left / HOUR)}${t("h")}` : `${Math.floor(left / MINUTE)}${t("m")}`;
  return (
    <Badge variant="overlay" className={cn(left < 3 * DAY && "text-warning", className)} title={`${t("Expires in")} ${text}`}>
      <Clock aria-hidden="true" />{text}
    </Badge>
  );
}
