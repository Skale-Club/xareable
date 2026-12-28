import type { ReactNode } from "react";
import { ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export const postGridClass = "grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-3 lg:grid-cols-4 lg:gap-x-5 2xl:grid-cols-6";

/**
 * One post in any gallery: personal posts, company posts, trash and schedules.
 * The picture is the button that opens it; `actions` stay on the date line.
 */
export function PostTile({ imageUrl, videoUrl, caption, meta, openLabel, onOpen, status, kind, actions, footer,
  featured = false, stacked = false, selected = false, faded = false, testId }: {
  imageUrl?: string | null;
  videoUrl?: string | null;
  caption?: string | null;
  meta?: ReactNode;
  openLabel?: string;
  onOpen?: () => void;
  /** Badge at the top right, such as Draft or Published. */
  status?: ReactNode;
  /** Badge at the bottom left, such as Carousel. */
  kind?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  featured?: boolean;
  stacked?: boolean;
  selected?: boolean;
  faded?: boolean;
  testId?: string;
}) {
  const Frame = onOpen ? "button" : "div";
  const media = cn(
    "absolute inset-0 h-full w-full object-contain transition-transform duration-300 motion-reduce:transform-none",
    onOpen && "group-hover:scale-[1.02]", featured && "sm:object-cover", faded && "opacity-60",
  );
  return (
    <article className={cn("group flex min-w-0 flex-col", featured && "col-span-2 row-span-2")} data-testid={testId}>
      <div className={cn("relative mb-2.5", featured && "sm:flex-1")}>
        {stacked && <div className="absolute inset-x-3 -top-1.5 h-4 rounded-t-xl bg-muted-foreground/25" aria-hidden="true" />}
        <Frame
          {...(onOpen ? { type: "button" as const, onClick: onOpen, "aria-label": openLabel } : {})}
          className={cn(
            "relative z-10 block aspect-square w-full overflow-hidden rounded-xl bg-muted outline-none ring-offset-4 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring",
            featured && "sm:aspect-auto sm:h-full", selected && "ring-2 ring-primary",
          )}
        >
          {imageUrl && <img src={imageUrl} alt="" aria-hidden="true" loading="lazy" referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full scale-125 object-cover opacity-50 blur-xl" />}
          {videoUrl ? <video src={videoUrl} poster={imageUrl ?? undefined} preload="metadata" muted playsInline className={media} />
            : imageUrl ? <img src={imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className={media} />
            : <ImageIcon aria-hidden="true" className="absolute inset-0 m-auto size-8 text-muted-foreground" />}
        </Frame>
        {status && <div className="pointer-events-none absolute right-2 top-2 z-20 flex max-w-[calc(100%-1rem)] justify-end [&>*]:block [&>*]:truncate">{status}</div>}
        {kind && <div className="pointer-events-none absolute bottom-2 left-2 z-20 flex flex-wrap gap-1">{kind}</div>}
      </div>
      {caption && <p className={cn("mb-1 line-clamp-2 break-words text-sm leading-snug", featured && "text-base font-medium")}>{caption}</p>}
      <div className="flex min-h-7 items-center justify-between gap-2">
        <span className="min-w-0 truncate text-xs text-muted-foreground">{meta}</span>
        {actions && <div className="flex shrink-0 items-center gap-0.5">{actions}</div>}
      </div>
      {footer && <div className="mt-2 flex flex-wrap gap-2">{footer}</div>}
    </article>
  );
}
