import type { ReactNode } from "react";
import * as AccordionPrimitive from "@radix-ui/react-accordion";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** Items that open in place to be edited, one at a time. */
export function CollapsibleList({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <AccordionPrimitive.Root type="single" collapsible className={cn("space-y-2", className)}>{children}</AccordionPrimitive.Root>
  );
}

export function CollapsibleItem({ value, title, detail, icon, aside, actions, children, testId }: {
  value: string;
  title: ReactNode;
  detail?: ReactNode;
  icon?: ReactNode;
  /** Short preview before the arrow. */
  aside?: ReactNode;
  /** Buttons that work without opening the item. */
  actions?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <AccordionPrimitive.Item value={value} data-testid={testId} className="overflow-hidden rounded-xl border">
      <AccordionPrimitive.Header className="flex items-center gap-1 pr-2">
        <AccordionPrimitive.Trigger className="group flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-xl py-2.5 pl-4 pr-2 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          {icon}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{title}</span>
            {detail && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{detail}</span>}
          </span>
          {aside}
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
        </AccordionPrimitive.Trigger>
        {actions && <span className="flex shrink-0 items-center">{actions}</span>}
      </AccordionPrimitive.Header>
      <AccordionPrimitive.Content className="overflow-hidden data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down motion-reduce:animate-none">
        <div className="space-y-field border-t p-4 sm:p-5">{children}</div>
      </AccordionPrimitive.Content>
    </AccordionPrimitive.Item>
  );
}
