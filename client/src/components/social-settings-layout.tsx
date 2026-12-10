import type { ReactNode } from "react";
import { Facebook, Instagram, Link2 } from "lucide-react";

export function SocialSettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="w-full divide-y overflow-hidden rounded-xl border bg-card text-card-foreground">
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
      className="grid min-w-0 gap-4 p-4 sm:p-6 md:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] md:gap-8">
      <div className="min-w-0 space-y-1.5">
        <h2 id={id} className="text-base font-semibold tracking-tight">{title}</h2>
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
  const Icon = platform === "instagram" ? Instagram : platform === "facebook" ? Facebook : Link2;
  const platformName = platform.charAt(0).toUpperCase() + platform.slice(1);
  const displayName = name?.trim();
  const normalizedUsername = username?.trim().replace(/^@+/, "");
  const handle = normalizedUsername ? "@" + normalizedUsername : "";
  const hasDisplayName = displayName && displayName.toLowerCase() !== platform.toLowerCase()
    && displayName.replace(/^@+/, "").toLowerCase() !== normalizedUsername?.toLowerCase();
  const title = (hasDisplayName && displayName) || handle || platformName;

  return (
    <span className="flex min-w-0 items-center gap-3">
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg border bg-muted/50 text-muted-foreground">
        <Icon className="size-4" />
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
