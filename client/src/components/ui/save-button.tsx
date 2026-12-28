import { Check } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

export function SaveButton({ pending = false, disabled, type = "submit", children, ...props }: ButtonProps & { pending?: boolean }) {
  return (
    <Button type={type} disabled={disabled || pending} {...props}>
      {pending ? <Spinner /> : <Check aria-hidden="true" />}
      {children}
    </Button>
  );
}
