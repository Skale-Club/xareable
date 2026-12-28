import { useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** Small picture for tables. Tries each address in order, and a video shows its first frame. */
export function MediaThumb({ images, videoUrl, className }: { images: readonly (string | null | undefined)[]; videoUrl?: string | null; className?: string }) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const available = (url: string | null | undefined): url is string => Boolean(url) && !failed.includes(url!);
  const image = images.find(available);
  const media = "size-full object-cover";
  return (
    <span className={cn("flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted", className)}>
      {image ? <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" className={media} onError={() => setFailed([...failed, image])} />
        : available(videoUrl) ? <video src={`${videoUrl}#t=0.1`} muted playsInline preload="metadata" className={media} onError={() => setFailed([...failed, videoUrl])} />
        : <ImageIcon aria-hidden="true" className="size-5 text-muted-foreground" />}
    </span>
  );
}
