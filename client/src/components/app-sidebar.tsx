import { useLocation, useSearch, Link } from "wouter";
import { useAuth } from "@/lib/auth";
import { useAdminMode } from "@/lib/admin-mode";
import { usePostCreator } from "@/lib/post-creator";
import { useTranslation } from "@/hooks/useTranslation";
import { useAppName } from "@/lib/app-settings";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PlusCircle, Image, Settings, LogOut, Sparkles, Users, Home, CreditCard, Star, Banknote, Link2, LayoutDashboard, Trash2, ThumbsUp, Bot, Building2, ChevronsUpDown, Check, Shield } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { DEFAULT_STYLE_CATALOG, type StyleCatalog } from "@shared/schema";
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
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={isOpen}
        onClick={() => {
          onNavigate();
          if (company) navigate("/dashboard");
          openCreator();
        }}
        data-testid={company ? "nav-new-draft" : "nav-new-post"}
        className="text-white hover:text-white border-0 [background:linear-gradient(45deg,#8b5cf6,#f472b6,#fb923c)] hover:[background:linear-gradient(45deg,#9d7af7,#f589c3,#fca355)] transition-all"
      >
        <PlusCircle />
        <span>{t(draftOnly ? "New draft" : "New Post")}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function AppSidebar() {
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const { isMobile, setOpenMobile } = useSidebar();
  const appName = useAppName();
  const { user, session, profile, brand: personalBrand, signOut } = useAuth();
  const { activeWorkspace, workspaces, schemaReady, isPlatformAdmin, selectWorkspace } = useWorkspace();
  const company = activeWorkspace?.kind === "company" ? activeWorkspace : null;
  const companyGeneration = useWorkspaceGeneration(company?.id ?? "", session?.access_token ?? "", user?.id ?? "");
  const { isAdminMode, setAdminMode } = useAdminMode();
  const brand = company || isAdminMode ? null : personalBrand;
  const { t } = useTranslation();
  const { data: styleCatalog } = useQuery<StyleCatalog>({
    queryKey: ["/api/style-catalog"],
    enabled: !!brand,
  });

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
  const styles = styleCatalog?.styles || DEFAULT_STYLE_CATALOG.styles;
  const brandStyle = styles.find((item) => item.id === brand?.mood);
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
  const logoUrl = isAdminMode ? null : company?.logo_url ?? brand?.logo_url;
  const socialActive = Boolean(company && location === "/settings" && new URLSearchParams(search).get("tab") === "social");
  const sidebarIdentity = (
    <span className="flex min-w-0 flex-1 items-center gap-2.5">
      {logoUrl ? (
        <img
          src={logoUrl}
          alt={workspaceName ?? appName}
          referrerPolicy="no-referrer"
          className="max-w-16 max-h-10 h-10 rounded-lg object-contain flex-shrink-0"
          data-testid="sidebar-brand-logo"
        />
      ) : (
        <span className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: "linear-gradient(45deg, #c4b5fd, #fbcfe8, #fed7aa)" }}>
          <Sparkles className="w-4 h-4 text-violet-800" aria-hidden="true" />
        </span>
      )}
      <span className="min-w-0">
        <span className="block font-bold text-sm tracking-tight truncate">
          {isAdminMode ? t("Admin Panel") : appName}
        </span>
        {!isAdminMode && workspaceName && (
          <span className="block text-xs text-muted-foreground truncate">{workspaceName}</span>
        )}
      </span>
    </span>
  );

  return (
    <Sidebar>
      <SidebarHeader className={showSwitcher ? "p-2" : "p-4"}>
        {showSwitcher ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="w-full cursor-pointer justify-start px-2 py-2 text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring data-[state=open]:bg-sidebar-accent"
                aria-label={workspaceName ? `${t("Switch company")}: ${workspaceName}` : t("Switch company")}
                data-testid="button-workspace-switcher"
              >
                {sidebarIdentity}
                <ChevronsUpDown className="mr-2 h-4 w-4" aria-hidden="true" />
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
          <Link href="/dashboard" onClick={closeMobileMenu} className="min-w-0" data-testid="link-home">
            {sidebarIdentity}
          </Link>
        )}
      </SidebarHeader>

      <SidebarContent>
        {!isAdminMode ? (
          // User Panel Navigation
          <>
            <SidebarGroup>
              <SidebarGroupLabel>{t("Navigation")}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {!company && brand && <NewPostButton onNavigate={closeMobileMenu} />}
                  {company && roleCan(company.role, "create_content") && (
                    <NewPostButton company draftOnly={!companyGeneration.data?.sources.length} onNavigate={closeMobileMenu} />
                  )}
                  {visibleUserNavItems.map((item) => (
                    <SidebarMenuItem key={item.title}>
                      <SidebarMenuButton asChild isActive={socialActive ? item === socialNavItem : location === item.url}>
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

            {brand && (
              <SidebarGroup>
                <SidebarGroupLabel>{t("Brand Info")}</SidebarGroupLabel>
                <SidebarGroupContent className="px-2 space-y-3 text-xs">
                  <div>
                    <div className="text-muted-foreground mb-0.5">{t("Company")}</div>
                    <div className="font-medium truncate">{brand.company_name}</div>
                  </div>

                  <div>
                    <div className="text-muted-foreground mb-0.5">{t("Industry")}</div>
                    <div className="font-medium truncate">{brand.company_type}</div>
                  </div>

                  <div>
                    <div className="text-muted-foreground mb-1">{t("Colors")}</div>
                    <div className="flex items-center gap-1.5">
                      <div
                        className="w-5 h-5 rounded-sm border border-border"
                        style={{ backgroundColor: brand.color_1 }}
                      />
                      <div
                        className="w-5 h-5 rounded-sm border border-border"
                        style={{ backgroundColor: brand.color_2 }}
                      />
                      {brand.color_3 && (
                        <div
                          className="w-5 h-5 rounded-sm border border-border"
                          style={{ backgroundColor: brand.color_3 }}
                        />
                      )}
                      {brand.color_4 && (
                        <div
                          className="w-5 h-5 rounded-sm border border-border"
                          style={{ backgroundColor: brand.color_4 }}
                        />
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="text-muted-foreground mb-0.5">{t("Style")}</div>
                    <div className="font-medium">{t(brandStyle?.label || brand.mood)}</div>
                  </div>

                  {profile?.api_key && (profile?.is_admin || profile?.is_affiliate) && (
                    <div>
                      <div className="text-muted-foreground mb-0.5">{t("API Key")}</div>
                      <div className="flex items-center gap-1.5 text-green-500">
                        <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
                        <span className="font-medium">{t("Configured")}</span>
                      </div>
                    </div>
                  )}
                </SidebarGroupContent>
              </SidebarGroup>
            )}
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
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground truncate">
              {user?.email}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={signOut}
            data-testid="button-signout"
          >
            <LogOut className="w-4 h-4" />
          </Button>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
