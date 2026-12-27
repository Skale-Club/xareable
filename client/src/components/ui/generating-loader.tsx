import { XMark } from "@/components/x-mark";
import { Progress } from "@/components/ui/progress";

/** The app is making a post: the only place where the brand X moves. */
export function GeneratingLoader({ title, message, progress }: { title: string; message?: string; progress: number }) {
  return (
    <div role="status" className="mx-auto w-full max-w-sm text-center">
      <XMark className="mx-auto h-20 w-20 animate-[x-mark-turn_2.4s_ease-in-out_infinite] motion-reduce:animate-none" />
      <h2 className="section-title mt-6">{title}</h2>
      <p className="mt-2 min-h-5 text-sm text-muted-foreground">{message}</p>
      <Progress value={progress} className="mt-6" />
      <p className="mt-2 text-xs tabular-nums text-muted-foreground">{Math.round(progress)}%</p>
    </div>
  );
}
