import { useState } from "react";
import { useLocation, Link } from "wouter";
import { useAuth } from "@/lib/auth";
import { useAdminMode } from "@/lib/admin-mode";
import { usePostCreator } from "@/lib/post-creator";
import { useTranslation } from "@/hooks/useTranslation";
import { useAppLogo, useAppName } from "@/lib/app-settings";
import { useWorkspace } from "@/lib/workspace";
import { useWorkspaceGeneration } from "@/components/workspace-generation";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarFooter,
  SidebarHeader,
  useSidebar,
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { XMark } from "@/components/x-mark";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Plus, Image, Settings, LogOut, Sparkles, Users, Home, CreditCard, Star, Banknote, Link2, LayoutDashboard, Trash2, ThumbsUp, Bot, Building2, ChevronsUpDown, Check, Shield } from "lucide-react";
import { roleCan } from "@shared/workspace-permissions";

const workspaceSetupNavItem = { title: "Workspaces", url: "/workspaces", icon: Building2 };
const companyDirectoryNavItem = { title: "Workspaces", url: "/admin/workspaces", icon: Building2, page: "workspaces" };
const workspaceContentNavItems = [
  { title: "Posts", url: "/dashboard", icon: Image },
  { title: "Autopilot", url: "/autopilot", icon: Bot },
  { title: "Trash", url: "/trash", icon: Trash2 },
];
const settingsNavItem = { title: "Settings", url: "/settings", icon: Settings };
const socialNavItem = { title: "Integrations", url: "/settings?tab=social", icon: Link2 };
const userNavItems: Array<typeof settingsNavItem & { requiresAffiliate?: boolean }> = [
  ...workspaceContentNavItems,
  { title: "Billing", url: "/billing", icon: CreditCard },
  { title: "Affiliate", url: "/affiliate", icon: Star, requiresAffiliate: true },
  settingsNavItem,
];

const adminNavItems = [
  { title: "Dashboard", url: "/admin/dashboard", icon: LayoutDashboard, page: "dashboard" },
  { title: "Users", url: "/admin/users", icon: Users, page: "users" },
  { title: "Generations", url: "/admin/generations", icon: Image, page: "generations" },
  { title: "Quality", url: "/admin/quality", icon: ThumbsUp, page: "quality" },
  { title: "Pricing", url: "/admin/pricing", icon: Banknote, page: "pricing" },
  { title: "Post Creation", url: "/admin/post-creation", icon: Sparkles, page: "post-creation" },
  { title: "Landing Page", url: "/admin/landing", icon: Home, page: "landing" },
  { title: "SEO", url: "/admin/seo", icon: Sparkles, page: "seo" },
  { title: "App Settings", url: "/admin/settings", icon: Settings, page: "settings" },
  { title: "Integrations", url: "/admin/integrations", icon: Link2, page: "integrations" },
];

function NewPostButton({ company = false, draftOnly = false, onNavigate }: {
  company?: boolean; draftOnly?: boolean; onNavigate: () => void;
}) {
  const { openCreator, isOpen } = usePostCreator();
  const [, navigate] = useLocation();
  const { t } = useTranslation();
  return (
    <Button
      variant="onBrand"
      className="mb-4 min-h-12 w-full text-base shadow-lg shadow-violet-950/25"
      aria-expanded={isOpen}
      onClick={() => {
        onNavigate();
        if (company) navigate("/dashboard");
        openCreator();
      }}
      data-testid={company ? "nav-new-draft" : "nav-new-post"}
    >
      <Plus aria-hidden="true" />
      {t(draftOnly ? "New draft" : "New Post")}
    </Button>
  );
}

export function AppSidebar() {
  const [location, setLocation] = useLocation();
  const { isMobile, setOpenMobile } = useSidebar();
  const appName = useAppName();
  const appLogoUrl = useAppLogo();
  const { user, session, profile, brand: personalBrand, signOut } = useAuth();
  const { activeWorkspace, workspaces, schemaReady, isPlatformAdmin, selectWorkspace } = useWorkspace();
  const company = activeWorkspace?.kind === "company" ? activeWorkspace : null;
  const companyGeneration = useWorkspaceGeneration(company?.id ?? "", session?.access_token ?? "", user?.id ?? "");
  const { isAdminMode, setAdminMode } = useAdminMode();
  const brand = company || isAdminMode ? null : personalBrand;
  const { t } = useTranslation();

  const account = user?.email || (user?.phone && `+${user.phone}`);
  const isAdmin = profile?.is_admin;
  const isAffiliate = profile?.is_affiliate;
  const showSwitcher = Boolean(isAdmin || isPlatformAdmin) || workspaces.some((workspace) => workspace.kind === "company");
  const closeMobileMenu = () => {
    if (isMobile) setOpenMobile(false);
  };
  const switchToWorkspace = (workspaceId: string | null) => {
    if (!selectWorkspace(workspaceId)) return;
    closeMobileMenu();
    setAdminMode(false);
    setLocation("/dashboard");
  };
  const visibleUserNavItems = company ? [...workspaceContentNavItems, settingsNavItem, socialNavItem]
    : !brand ? [workspaceSetupNavItem]
    : userNavItems.filter(
        (item) => (!item.requiresAffiliate || isAffiliate) && !(item.title === "Billing" && (isAdmin || isAffiliate))
      );
  const visibleAdminNavItems = [
    ...(isAdmin ? adminNavItems : []),
    ...(isPlatformAdmin ? [companyDirectoryNavItem] : []),
  ];
  const adminPageSegment = location.startsWith("/admin") ? (location.split("/")[2] || "dashboard") : null;
  const activeAdminPage =
    adminPageSegment === "styles"
      ? "post-creation"
      : (
        ["token-spend", "token-spend-overview", "spend-overview", "usage-overview"].includes(adminPageSegment || "")
          ? "pricing"
          : adminPageSegment
      );

  const workspaceName = company?.name || brand?.company_name || activeWorkspace?.name;
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);
  const logoUrl = isAdminMode ? null : company?.logo_url ?? brand?.logo_url;
  const sidebarIdentity = (
    <span className="flex min-w-0 flex-1 items-center gap-2.5">
      {logoUrl && logoUrl !== failedLogoUrl ? (
        <img
          src={logoUrl}
          onError={() => setFailedLogoUrl(logoUrl)}
          alt={workspaceName ?? appName}
          referrerPolicy="no-referrer"
          className="h-8 w-8 flex-shrink-0 rounded-md object-cover"
          data-testid="sidebar-brand-logo"
        />
      ) : (
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md bg-white">
          <XMark className="h-5 w-5" />
        </span>
      )}
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold">
          {isAdminMode ? t("Admin Panel") : workspaceName || appName}
        </span>
      </span>
    </span>
  );

  return (
    <Sidebar>
      <SidebarHeader className="gap-4 px-3 pb-2 pt-4">
        <Link href="/dashboard" onClick={closeMobileMenu} className="w-fit rounded-md px-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" data-testid="link-app-home">
          <img src={appLogoUrl || "/logo.svg"} alt={appName} className="h-7 w-auto max-w-44 object-contain object-left" />
        </Link>
        {showSwitcher ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="w-full cursor-pointer justify-start rounded-lg bg-white/15 px-2.5 py-2 text-left hover:bg-white/20 focus-visible:ring-white focus-visible:ring-offset-0 data-[state=open]:bg-white/25"
                aria-label={workspaceName ? `${t("Switch company")}: ${workspaceName}` : t("Switch company")}
                data-testid="button-workspace-switcher"
              >
                {sidebarIdentity}
                <ChevronsUpDown className="h-4 w-4 opacity-80" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64" data-testid="menu-workspace-switcher">
              <DropdownMenuLabel>{t("Workspaces")}</DropdownMenuLabel>
              {!schemaReady ? (
                <DropdownMenuItem disabled>
                  {t("Companies are not set up yet (platform migration pending).")}
                </DropdownMenuItem>
              ) : (
                <>
                  {!workspaces.some((workspace) => workspace.kind === "personal") && (
                    <DropdownMenuItem onSelect={() => switchToWorkspace(null)} data-testid="switch-workspace-personal">
                      <Home className="mr-2 h-4 w-4" />
                      <span className="flex-1">{t("Personal workspace")}</span>
                      {!company && <Check className="ml-2 h-4 w-4" />}
                    </DropdownMenuItem>
                  )}
                  {workspaces.map((workspace) => (
                    <DropdownMenuItem
                      key={workspace.id}
                      onSelect={() => switchToWorkspace(workspace.id)}
                      data-testid={`switch-workspace-${workspace.slug}`}
                    >
                      {workspace.kind === "personal" ? <Home className="mr-2 h-4 w-4" /> : <Building2 className="mr-2 h-4 w-4" />}
                      <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
                      <span className="ml-2 text-xs capitalize text-muted-foreground">{t(workspace.role)}</span>
                      {activeWorkspace?.id === workspace.id && <Check className="ml-2 h-4 w-4" />}
                    </DropdownMenuItem>
                  ))}
                </>
              )}
              {isPlatformAdmin && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => {
                    closeMobileMenu();
                    setAdminMode(true);
                    setLocation("/admin/workspaces");
                  }} data-testid="switch-all-workspaces">
                    {t("Add or manage companies")}
                  </DropdownMenuItem>
                </>
              )}
              {isAdmin && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>{t("Mode")}</DropdownMenuLabel>
                  <DropdownMenuItem
                    onClick={() => {
                      closeMobileMenu();
                      setAdminMode(false);
                      setLocation("/dashboard");
                    }}
                    data-testid="switch-mode-regular"
                  >
                    <span className="flex-1">{t("Regular mode")}</span>
                    {!isAdminMode && <Check className="h-4 w-4" />}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      closeMobileMenu();
                      setAdminMode(true);
                      setLocation("/admin/dashboard");
                    }}
                    data-testid="switch-mode-super-admin"
                  >
                    <Shield className="mr-2 h-4 w-4" />
                    <span className="flex-1">{t("Super admin mode")}</span>
                    {isAdminMode && <Check className="h-4 w-4" />}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Link href="/dashboard" onClick={closeMobileMenu} className="flex min-w-0 rounded-lg bg-white/15 px-2.5 py-2" data-testid="link-home">
            {sidebarIdentity}
          </Link>
        )}
      </SidebarHeader>

      <SidebarContent>
        {!isAdminMode ? (
          // User Panel Navigation
          <>
            <SidebarGroup>
              <SidebarGroupContent>
                {!company && brand && <NewPostButton onNavigate={closeMobileMenu} />}
                {company && roleCan(company.role, "create_content") && (
                  <NewPostButton company draftOnly={!companyGeneration.data?.sources.length} onNavigate={closeMobileMenu} />
                )}
                <SidebarMenu>
                  {visibleUserNavItems.map((item) => (
                    <SidebarMenuItem key={item.title}>
                      <SidebarMenuButton asChild isActive={location === item.url}>
                        <Link href={item.url} onClick={closeMobileMenu} data-testid={`nav-${item.title.toLowerCase().replace(/\s/g, "-")}`}>
                          <item.icon />
                          <span>{t(item.title)}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </>
        ) : (
          // Admin Panel Navigation
          <SidebarGroup>
            <SidebarGroupLabel>{t("Admin Navigation")}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {visibleAdminNavItems.map((item) => (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton
                      asChild
                      isActive={activeAdminPage === item.page}
                    >
                      <Link
                        href={item.url}
                        onClick={closeMobileMenu}
                        data-testid={`nav-admin-${item.title.toLowerCase().replace(/\s/g, "-")}`}
                      >
                        <item.icon />
                        <span>{t(item.title)}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter className="p-3 space-y-2">
        {profile?.is_admin && (
          <Button
            variant="ghost"
            size="sm"
            asChild
            className="w-full justify-start gap-2"
          >
            <a href="/" data-testid="nav-homepage">
              <Home className="w-4 h-4" />
              <span>{t("Go to Homepage")}</span>
            </a>
          </Button>
        )}
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-xs font-bold uppercase text-violet-800" aria-hidden="true">
            {account?.replace(/^\+/, "").charAt(0)}
          </span>
          <p className="min-w-0 flex-1 truncate text-xs text-white/90">{account}</p>
          <Button
            variant="ghost"
            size="icon"
            onClick={signOut}
            aria-label={t("Sign out")}
            className="h-8 w-8 shrink-0"
            data-testid="button-signout"
          >
            <LogOut className="w-4 h-4" />
          </Button>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
