import { XMark } from "@/components/x-mark";
import { cn } from "@/lib/utils";

interface PageLoaderProps {
  fullscreen?: boolean;
  label?: string;
  subtitle?: string;
  testId?: string;
}

/** Loading a whole page. Inside a panel, use LoadingState. */
export function PageLoader({ fullscreen = true, label, subtitle, testId = "page-loader" }: PageLoaderProps = {}) {
  return (
    <div
      role="status"
      data-testid={testId}
      className={cn(
        "flex flex-col items-center justify-center gap-4 text-center",
        fullscreen ? "min-h-[60vh] flex-1 bg-background py-24" : "py-24",
      )}
    >
      <XMark plain className="h-9 w-9 animate-pulse text-muted-foreground motion-reduce:animate-none" />
      {label && <p className="text-sm font-medium">{label}</p>}
      {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
    </div>
  );
}
