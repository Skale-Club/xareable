import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface IconActionProps extends Omit<ButtonProps, "children" | "size"> {
  icon: LucideIcon;
  label: string;
  /** Show only while the pointer is over the parent `group`. Always visible on touch screens. */
  onHover?: boolean;
}

/** An action shown as an icon, named by its tooltip. */
export const IconAction = React.forwardRef<HTMLButtonElement, IconActionProps>(
  ({ icon: Icon, label, onHover = false, className, variant = "ghost", type = "button", ...props }, ref) => (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button ref={ref} type={type} variant={variant} size="icon" aria-label={label}
            className={cn(
              "h-8 w-8 text-muted-foreground hover:text-foreground",
              onHover && "transition-opacity focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100",
              className,
            )} {...props}>
            <Icon aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  ),
);
IconAction.displayName = "IconAction";
