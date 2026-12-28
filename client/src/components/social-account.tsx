import type { ReactNode } from "react";
import { SocialPlatformIcon } from "@/components/social-platform-icon";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useTranslation } from "@/hooks/useTranslation";
import { isSocialPlatform, SOCIAL_PLATFORMS, SOCIAL_PLATFORM_NAMES, type SocialPlatform } from "@shared/social-platforms";

type Account = { id: string; platform: string; name?: string | null; username?: string | null };

export function SocialAccountIdentity({ platform, name, username }: Omit<Account, "id">) {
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

export function SocialAccountList<T extends Account>({ accounts, trailing, testIdPrefix }: {
  accounts: readonly T[];
  trailing: (account: T) => ReactNode;
  testIdPrefix?: string;
}) {
  return (
    <ul className="divide-y divide-card-border rounded-xl border">
      {accounts.map(account => (
        <li key={account.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3"
          data-testid={testIdPrefix && testIdPrefix + account.id}>
          <SocialAccountIdentity platform={account.platform} name={account.name} username={account.username} />
          {trailing(account)}
        </li>
      ))}
    </ul>
  );
}

export function ConnectAccountButtons({ onConnect, connecting, disabled, children }: {
  onConnect: (platform: SocialPlatform) => void;
  connecting?: SocialPlatform | null;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap gap-2">
      {SOCIAL_PLATFORMS.map(platform => (
        <Button key={platform} type="button" variant="outline" disabled={disabled || Boolean(connecting)}
          onClick={() => onConnect(platform)} data-testid={`button-connect-${platform}`}>
          {connecting === platform ? <Spinner /> : <SocialPlatformIcon platform={platform} />}
          {t(`Connect ${SOCIAL_PLATFORM_NAMES[platform]}`)}
        </Button>
      ))}
      {children}
    </div>
  );
}

export function ZernioKeyLink() {
  const { t } = useTranslation();
  return (
    <a href="https://zernio.com/dashboard/api-keys" target="_blank" rel="noreferrer"
      className="underline underline-offset-4 hover:text-foreground">{t("Create a Zernio API key")}</a>
  );
}
