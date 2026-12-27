import { useState, type FormEvent } from "react";
import { ArrowUp, ImageIcon, LayoutPanelTop } from "lucide-react";
import { Button } from "@/components/ui/button";
import { XMark } from "@/components/x-mark";
import { useTranslation } from "@/hooks/useTranslation";
import { usePostCreator, type PostStarter } from "@/lib/post-creator";
import { cn } from "@/lib/utils";

const TYPES = [
  { value: "image", label: "Image", icon: ImageIcon },
  { value: "carousel", label: "Carousel", icon: LayoutPanelTop },
] as const;

export function PostComposer() {
  const { openCreator } = usePostCreator();
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [contentType, setContentType] = useState<PostStarter["contentType"]>("image");

  function submit(event?: FormEvent) {
    event?.preventDefault();
    openCreator({ text: text.trim(), contentType });
    setText("");
  }

  return (
    <section className="relative isolate overflow-hidden px-4 pb-10 pt-8 sm:px-8 sm:pb-14 sm:pt-14">
      <div className="pointer-events-none absolute -right-16 -top-16 -z-10 w-56 rotate-12 sm:-right-10 sm:-top-24 sm:w-80 lg:right-10 lg:w-[26rem]">
        <XMark className="x-mark-bloom w-full" />
      </div>
      <h2 className="max-w-[11ch] font-display text-[2.75rem] font-black leading-[0.95] tracking-tight sm:text-6xl lg:text-7xl">
        {t("What are we posting today?")}
      </h2>
      <form
        onSubmit={submit}
        className="mt-7 max-w-3xl rounded-[1.75rem] bg-white p-3 text-violet-950 shadow-2xl shadow-black/40 focus-within:ring-4 focus-within:ring-violet-400 sm:mt-9 sm:p-4"
      >
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          rows={2}
          aria-label={t("What are we posting today?")}
          placeholder={t("Example: Friday deal, buy one coffee and get another")}
          className="block w-full resize-none bg-transparent px-2 py-1 text-lg leading-snug outline-none placeholder:text-violet-950/55 sm:text-xl"
          data-testid="composer-text"
        />
        <div className="mt-2 flex items-center gap-1.5">
          <div role="group" aria-label={t("Content Type")} className="flex gap-1.5">
            {TYPES.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                aria-pressed={contentType === value}
                onClick={() => setContentType(value)}
                className={cn(
                  "flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-700 sm:px-4",
                  contentType === value ? "bg-violet-100 text-violet-800" : "text-violet-950/70 hover:bg-violet-50",
                )}
                data-testid={`composer-type-${value}`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {t(label)}
              </button>
            ))}
          </div>
          <Button type="submit" variant="brand" className="ml-auto w-10 px-0 text-base sm:min-h-12 sm:w-auto sm:px-6" data-testid="composer-submit">
            <span className="sr-only sm:not-sr-only">{t("Create Post")}</span>
            <ArrowUp className="sm:hidden" aria-hidden="true" />
          </Button>
        </div>
      </form>
    </section>
  );
}
