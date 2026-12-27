import type { ReactNode } from "react";
import { SocialPlatformIcon } from "@/components/social-platform-icon";
import { isSocialPlatform, SOCIAL_PLATFORM_NAMES } from "@shared/social-platforms";

export function SocialSettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="w-full divide-y divide-card-border overflow-hidden rounded-2xl border border-card-border bg-card text-card-foreground">
      {children}
    </div>
  );
}

export function SocialSettingsSection({ id, title, description, badge, children }: {
  id: string;
  title: string;
  description?: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id}
      className="grid min-w-0 gap-4 p-5 sm:p-6 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] md:gap-8">
      <div className="min-w-0 space-y-1.5">
        <h2 id={id} className="section-title">{title}</h2>
        {description && <p className="max-w-prose text-sm text-muted-foreground">{description}</p>}
        {badge}
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  );
}

export function SocialAccountIdentity({ platform, name, username }: {
  platform: string;
  name?: string | null;
  username?: string | null;
}) {
  const platformName = isSocialPlatform(platform) ? SOCIAL_PLATFORM_NAMES[platform] : platform.charAt(0).toUpperCase() + platform.slice(1);
  const displayName = name?.trim();
  const normalizedUsername = username?.trim().replace(/^@+/, "");
  const handle = normalizedUsername ? "@" + normalizedUsername : "";
  const hasDisplayName = displayName && displayName.toLowerCase() !== platform.toLowerCase()
    && displayName.replace(/^@+/, "").toLowerCase() !== normalizedUsername?.toLowerCase();
  const title = (hasDisplayName && displayName) || handle || platformName;

  return (
    <span className="flex min-w-0 items-center gap-3">
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
        <SocialPlatformIcon platform={platform} className="size-4" />
      </span>
      <span className="min-w-0">
        <span className="block break-words text-sm font-medium">{title}</span>
        {title !== platformName && (
          <span className="block break-words text-xs text-muted-foreground">
            {hasDisplayName && handle ? handle + " · " + platformName : platformName}
          </span>
        )}
      </span>
    </span>
  );
}
