import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Building2, ChevronDown, ImageIcon, ImagePlus, ListTree, Palette, Plug, Share2, Sparkles, type LucideIcon } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useTranslation } from "@/hooks/useTranslation";
import { cn } from "@/lib/utils";

type SettingsSection = "info" | "colors" | "logo" | "style" | "social" | "mcp" | "generation";

type SettingsNavItem = {
  section: SettingsSection;
  title: string;
  icon: LucideIcon;
};

type SettingsNavGroup = {
  title: string;
  items: SettingsNavItem[];
};

const brandItems: SettingsNavItem[] = [
  { section: "info", title: "Info", icon: Building2 },
  { section: "colors", title: "Colors", icon: Palette },
  { section: "logo", title: "Logo", icon: ImageIcon },
  { section: "style", title: "Style", icon: ImagePlus },
];
const socialItem: SettingsNavItem = { section: "social", title: "Social", icon: Share2 };
const generationItem: SettingsNavItem = { section: "generation", title: "Generation", icon: Sparkles };
const mcpItem: SettingsNavItem = { section: "mcp", title: "MCP", icon: Plug };

export function getSettingsNavGroups({ company = false, generation = false } = {}): SettingsNavGroup[] {
  const groups = [
    { title: "Brand", items: brandItems },
    { title: "Publication", items: generation ? [socialItem, generationItem] : [socialItem] },
  ];
  if (company) groups.push({ title: "Integrations", items: [mcpItem] });
  return groups;
}

export function resolveSettingsSection(search: string, groups: SettingsNavGroup[]): SettingsSection {
  const requested = new URLSearchParams(search).get("tab");
  return groups.flatMap(group => group.items).find(item => item.section === requested)?.section ?? "info";
}

export function settingsSectionHref(section: SettingsSection): string {
  return section === "info" ? "/settings" : "/settings?tab=" + section;
}

function SettingsNavigation({ groups, activeSection, onNavigate }: {
  groups: SettingsNavGroup[];
  activeSection: SettingsSection;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();

  return (
    <nav aria-label={t("Settings sections")} className="space-y-5 p-3">
      {groups.map(group => (
        <div key={group.title} className="space-y-1">
          <p className="px-2 text-xs font-semibold text-muted-foreground">{t(group.title)}</p>
          <ul className="space-y-0.5">
            {group.items.map(item => {
              const active = item.section === activeSection;
              return (
                <li key={item.section}>
                  <Link href={settingsSectionHref(item.section)}
                    aria-current={active ? "page" : undefined}
                    onClick={onNavigate}
                    data-testid={"settings-nav-" + item.section}
                    className={cn(
                      "relative flex min-h-10 items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      active ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}>
                    {active && <span aria-hidden="true" className="absolute inset-y-2.5 left-0 w-0.5 rounded-r bg-current" />}
                    <item.icon aria-hidden="true" className="size-4 shrink-0" />
                    <span className="min-w-0 break-words">{t(item.title)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function SettingsPageLayout({ title, description, eyebrow, headerAction, groups, activeSection, children, testId, titleTestId }: {
  title: string;
  description?: string;
  eyebrow?: string;
  headerAction?: ReactNode;
  groups: SettingsNavGroup[];
  activeSection: SettingsSection;
  children: ReactNode;
  testId?: string;
  titleTestId?: string;
}) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
  }, [activeSection]);
  useEffect(() => {
    if (!menuOpen) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => {
      if (desktop.matches) setMenuOpen(false);
    };
    desktop.addEventListener("change", closeOnDesktop);
    closeOnDesktop();
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [menuOpen]);
  function closeWithEscape(event: KeyboardEvent<HTMLElement>) {
    if (!menuOpen || event.key !== "Escape") return;
    event.preventDefault();
    setMenuOpen(false);
  }

  const activeTitle = groups.flatMap(group => group.items).find(item => item.section === activeSection)?.title ?? "Info";

  return (
    <div className="flex min-h-0 flex-1" data-testid={testId}>
      <aside className="hidden w-48 shrink-0 flex-col overflow-y-auto border-r bg-card/60 lg:flex"
        data-testid="settings-navigation-desktop">
        <p className="border-b px-5 py-4 text-sm font-semibold">{t("Settings")}</p>
        <SettingsNavigation groups={groups} activeSection={activeSection} />
      </aside>
      <div ref={contentRef} className="min-w-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              {eyebrow && <p className="text-sm text-muted-foreground">{eyebrow}</p>}
              <h1 className="break-words text-xl font-semibold tracking-tight" data-testid={titleTestId}>{title}</h1>
              {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
            </div>
            {headerAction}
          </header>
          <div className="lg:hidden">
            <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
              <SheetTrigger asChild>
                <Button variant="outline" data-testid="settings-navigation-trigger" aria-label={t("Settings sections")}
                  className="w-full justify-start gap-2.5 sm:w-auto" onKeyDown={closeWithEscape}>
                  <ListTree aria-hidden="true" className="size-4" />
                  <span className="min-w-0 flex-1 text-left">{t(activeTitle)}</span>
                  <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" aria-describedby={undefined} onKeyDownCapture={closeWithEscape}
                className="w-[min(19rem,85vw)] overflow-y-auto bg-card p-0"
                data-testid="settings-navigation-mobile">
                <SheetTitle className="border-b py-4 pl-5 pr-12 text-sm font-semibold">{t("Settings sections")}</SheetTitle>
                <SettingsNavigation groups={groups} activeSection={activeSection} onNavigate={() => setMenuOpen(false)} />
              </SheetContent>
            </Sheet>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
