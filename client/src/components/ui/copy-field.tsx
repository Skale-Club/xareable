import { CopyButton } from "@/components/ui/copy-button";
import { Input } from "@/components/ui/input";

/** A value to copy: a link, a key or a server address. */
export function CopyField({ id, value, label, testId }: { id?: string; value: string; label?: string; testId?: string }) {
  return (
    <div className="flex gap-2">
      <Input id={id} aria-label={label} value={value} readOnly autoComplete="off" spellCheck={false}
        onFocus={event => event.target.select()} data-testid={testId} />
      <CopyButton value={value} data-testid={testId && `${testId}-copy`} />
    </div>
  );
}
