import { SocialAccountIdentity } from "@/components/social-settings-layout";
import { CheckField } from "@/components/ui/check-field";

/** Which connected social accounts receive a post. */
export function AccountPicker({ accounts, selected, onToggle, isDisabled, disabled = false, testIdPrefix }: {
  accounts: readonly { id: string; platform: string; name?: string | null; username?: string | null }[];
  selected: readonly string[];
  onToggle: (id: string, checked: boolean) => void;
  isDisabled?: (account: { id: string; platform: string }) => boolean;
  disabled?: boolean;
  testIdPrefix?: string;
}) {
  return (
    <div className="space-y-2">
      {accounts.map(account => (
        <CheckField key={account.id} checked={selected.includes(account.id)} disabled={disabled || isDisabled?.(account)}
          onChange={checked => onToggle(account.id, checked)} testId={testIdPrefix && testIdPrefix + account.id}
          label={<SocialAccountIdentity platform={account.platform} name={account.name} username={account.username} />} />
      ))}
    </div>
  );
}
