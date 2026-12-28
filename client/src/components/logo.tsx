import { useState, type MouseEvent } from "react";
import { motion, useMotionTemplate, useMotionValue } from "framer-motion";
import { useLandingContent } from "@/hooks/use-landing-content";
import { useAppName } from "@/lib/app-settings";
import { cn } from "@/lib/utils";

/** The wordmark. Moving the pointer over it reveals the alternate version. */
export function Logo({ className = "h-7" }: { className?: string }) {
  const appName = useAppName();
  const { content, settings } = useLandingContent();
  const [hovering, setHovering] = useState(false);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const mask = useMotionTemplate`radial-gradient(45px circle at ${x}px ${y}px, black 0%, transparent 100%)`;
  const logoUrl = content?.logo_url || settings?.logo_url;
  const altLogoUrl = logoUrl ? content?.alt_logo_url : "/logo-color.svg";

  function follow(event: MouseEvent<HTMLElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    x.set(event.clientX - box.left);
    y.set(event.clientY - box.top);
  }

  return (
    <span className="relative inline-block" data-testid="link-logo"
      onMouseEnter={() => setHovering(true)} onMouseLeave={() => setHovering(false)} onMouseMove={follow}>
      <img src={logoUrl || "/logo.svg"} alt={appName} className={cn("block w-auto object-contain", className)} />
      {altLogoUrl && (
        <motion.img src={altLogoUrl} alt="" className="pointer-events-none absolute inset-0 h-full w-full object-contain transition-opacity duration-300"
          style={{ opacity: hovering ? 1 : 0, maskImage: mask, WebkitMaskImage: mask }} />
      )}
    </span>
  );
}
