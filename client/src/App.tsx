import { Spinner } from "@/components/ui/spinner";
import { Suspense, useEffect, useRef } from "react";
import { lazyWithRetry as lazy } from "@/lib/lazy-with-retry";
import { Router, Switch, Route, Redirect, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { APP_BASE, appPath } from "@/lib/app-path";
import { AuthProvider, useAuth } from "@/lib/auth";
import { PostCreatorProvider, usePostCreator } from "@/lib/post-creator";
import { PostViewerProvider, usePostViewer } from "@/lib/post-viewer";
import { AdminModeProvider, useAdminMode } from "@/lib/admin-mode";
import { AppSettingsProvider, useAppSettings } from "@/lib/app-settings";
import { useTranslation } from "@/hooks/useTranslation";
import { LanguageProvider } from "@/context/LanguageContext";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { Seo, buildPageTitle } from "@/components/seo";
import { LanguageToggle } from "@/components/ui/LanguageToggle";
import { Shield, ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageLoader } from "@/components/page-loader";
import { ErrorBoundary } from "@/components/error-boundary";
import { AuthDialogProvider, useAuthDialog, type AuthDialogTab } from "@/lib/auth-dialog";
import { WorkspaceProvider, useWorkspace } from "@/lib/workspace";
import { WorkspaceInvitations } from "@/components/workspace-invitations";
import { takeMcpGoogleReturn } from "@/lib/mcp-google-return";
import { useBackGuard, useGuardedLocation } from "@/hooks/use-unsaved-changes";

const LandingPage = lazy(() => import("@/pages/landing"));
const PrivacyPage = lazy(() => import("@/pages/privacy"));
const TermsPage = lazy(() => import("@/pages/terms"));
const SettingsPage = lazy(() => import("@/pages/settings"));
const OnboardingPage = lazy(() => import("@/pages/onboarding"));
const PostsPage = lazy(() => import("@/pages/posts"));
const SimulaGolEditorialPage = lazy(() => import("@/pages/simulagol-editorial"));
const TrashPage = lazy(() => import("@/pages/trash"));
const AutopilotPage = lazy(() => import("@/pages/autopilot"));
const WorkspaceAutopilotPage = lazy(() => import("@/pages/workspace-autopilot"));
const AdminPage = lazy(() => import("@/pages/admin"));
const CreditsPage = lazy(() => import("@/pages/credits"));
const AffiliateDashboardPage = lazy(() => import("@/pages/affiliate-dashboard"));
const WorkspacesPage = lazy(() => import("@/pages/workspaces"));
const WorkspaceSettingsPage = lazy(() => import("@/pages/workspace-settings"));
const WorkspacePostsPage = lazy(() => import("@/pages/workspace-posts"));
const McpAuthorizePage = lazy(() => import("@/pages/mcp-authorize"));
const PostCreatorDialog = lazy(() => import("@/components/post-creator-dialog").then((mod) => ({ default: mod.PostCreatorDialog })));
const PostViewerDialog = lazy(() => import("@/components/post-viewer-dialog").then((mod) => ({ default: mod.PostViewerDialog })));
const AuthDialog = lazy(() => import("@/components/auth-dialog").then((mod) => ({ default: mod.AuthDialog })));

function FullScreenSuspenseFallback() {
  return <PageLoader />;
}

function ContentSuspenseFallback() {
  return (
    <div className="flex-1 flex items-center justify-center">
      <Spinner className="w-6 h-6 text-muted-foreground" />
    </div>
  );
}

function LazyPostCreatorDialogMount() {
  const { isOpen } = usePostCreator();

  if (!isOpen) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <PostCreatorDialog />
    </Suspense>
  );
}

function LazyPostViewerDialogMount() {
  const { viewingPost } = usePostViewer();

  if (!viewingPost) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <PostViewerDialog key={viewingPost.id} />
    </Suspense>
  );
}

function LazyAuthDialogMount() {
  const { isOpen } = useAuthDialog();

  if (!isOpen) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <AuthDialog />
    </Suspense>
  );
}

function AdminBillingRedirect() {
  const { profile } = useAuth();

  if (profile?.is_admin) {
    return <Redirect to="/dashboard" />;
  }

  if (profile?.is_affiliate) {
    return <Redirect to="/affiliate" />;
  }

  return <CreditsPage />;
}

function getPrivatePageTitle(pathname: string, appName: string) {
  if (pathname === "/trash") return buildPageTitle("Trash", appName);
  if (pathname === "/autopilot") return buildPageTitle("Autopilot", appName);
  if (pathname.startsWith("/settings") || pathname === "/workspace-settings") {
    return buildPageTitle("Settings", appName);
  }

  if (pathname.startsWith("/billing")) {
    return buildPageTitle("Billing", appName);
  }

  if (pathname.startsWith("/credits")) {
    return buildPageTitle("Billing", appName);
  }

  if (pathname.startsWith("/affiliate")) {
    return buildPageTitle("Affiliate", appName);
  }

  if (pathname.startsWith("/admin")) {
    return buildPageTitle("Admin", appName);
  }

  if (pathname.startsWith("/onboarding")) {
    return buildPageTitle("Onboarding", appName);
  }

  return buildPageTitle("Posts", appName);
}

function AppContent() {
  const { user, profile, brand, loading } = useAuth();
  const { activeWorkspace, loading: workspaceLoading, loadFailed, reloadWorkspaces, selectWorkspace, isPlatformAdmin,
    invitationOffers, checkingInvitations, invitationCheckFailed, inviteCheckSkipped } = useWorkspace();
  const company = activeWorkspace?.kind === "company" ? activeWorkspace : null;
  const { isAdminMode, setAdminMode } = useAdminMode();
  const { settings } = useAppSettings();
  const { t } = useTranslation();
  const [location, setLocation] = useLocation();
  const appName = settings?.app_name || "";
  const appLogoUrl = settings?.logo_url;
  const privateDescription =
    settings?.app_description ||
    settings?.meta_description ||
    undefined;
  const isAdminRoute = location.startsWith("/admin");
  const isCompanyDirectory = location === "/admin/workspaces";
  const canViewAdminRoute = isAdminRoute && (isCompanyDirectory ? isPlatformAdmin : Boolean(profile?.is_admin));
  const workspaceOnly = Boolean(company) || (!brand && location === "/workspaces");
  const needsWorkspaceChoice = !brand && !workspaceOnly && !canViewAdminRoute && !inviteCheckSkipped;

  useEffect(() => {
    if (isAdminMode !== canViewAdminRoute) setAdminMode(canViewAdminRoute);
  }, [isAdminMode, canViewAdminRoute, setAdminMode]);

  if (loading || workspaceLoading || needsWorkspaceChoice && checkingInvitations) {
    return (
      <>
        <Seo
          title={getPrivatePageTitle(location, appName)}
          description={privateDescription}
          path={location}
          noindex
        />
        <PageLoader />
      </>
    );
  }

  if (!user) {
    return (
      <>
        <Seo
          title={buildPageTitle("Authentication Required", appName)}
          description={privateDescription}
          path={location}
          noindex
        />
        <Redirect to={`/login?redirect=${encodeURIComponent(location + window.location.search)}`} />
      </>
    );
  }

  if (loadFailed) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6">
        <p role="alert">{t("Could not load workspaces.")}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => void reloadWorkspaces()}>{t("Retry")}</Button>
          <Button variant="outline" onClick={() => {
            selectWorkspace(null);
            setLocation("/dashboard");
          }}>{t("Personal workspace")}</Button>
        </div>
      </div>
    );
  }

  if (needsWorkspaceChoice && (invitationOffers.length > 0 || invitationCheckFailed)) {
    return <WorkspaceInvitations firstVisit />;
  }

  if (!brand && !workspaceOnly && !canViewAdminRoute) {
    // Redirect to /onboarding if not already there
    if (location !== "/onboarding") {
      return <Redirect to="/onboarding" />;
    }

    return (
      <>
        <Seo
          title={buildPageTitle("Onboarding", appName)}
          description={privateDescription}
          path="/onboarding"
          favicon={settings?.favicon_url || "/pwa/icon-192.png"}
          noindex
        />
        <Suspense fallback={<FullScreenSuspenseFallback />}>
          <OnboardingPage />
        </Suspense>
      </>
    );
  }

  // If user has brand but is on onboarding page, redirect to dashboard
  if (brand && !company && location === "/onboarding") {
    return <Redirect to="/dashboard" />;
  }

  if (!profile) {
    return (
      <>
        <Seo
          title={getPrivatePageTitle(location, appName)}
          description={privateDescription}
          path={location}
          noindex
        />
        <div className="flex min-h-screen items-center justify-center p-6">
          <div className="max-w-md rounded-lg border border-border bg-card p-6 text-center shadow-sm">
            <h1 className="text-lg font-semibold">Finishing account setup</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              We&apos;re still loading your account profile. Please wait a moment and try again.
            </p>
          </div>
        </div>
      </>
    );
  }

  const style = {
    "--sidebar-width": "16rem",
    "--sidebar-width-icon": "3rem",
  };

  // If in admin mode and user is admin, show admin page
  if (canViewAdminRoute) {
    // Extract the tab from the URL
    const adminTabSegment = location.split("/")[2] || "dashboard";
    const adminTab =
      adminTabSegment === "styles"
        ? "post-creation"
        : (
          [
            "token-spend",
            "token-spend-overview",
            "spend-overview",
            "usage-overview",
          ].includes(adminTabSegment)
            ? "pricing"
            : adminTabSegment
        );

    return (
      <>
        <Seo
          title={buildPageTitle("Admin", appName)}
          description={privateDescription}
          path={location}
          noindex
        />
        <PostCreatorProvider>
          <PostViewerProvider>
            <SidebarProvider style={style as React.CSSProperties}>
              <div className="bg-sidebar flex h-dvh w-full">
                <AppSidebar />
                <div className="flex min-w-0 flex-1 flex-col md:pb-2 md:pr-2 md:peer-data-[state=collapsed]:pl-2">
                  <header className="flex h-14 flex-shrink-0 items-center justify-between gap-2 px-4 text-white md:h-12 md:px-2">
                    <div className="flex items-center gap-3">
                      <SidebarTrigger className="text-muted-foreground hover:bg-white/5" data-testid="button-sidebar-toggle" />
                      <img src={appLogoUrl || "/logo.svg"} alt={appName} className="h-6 w-auto max-w-36 object-contain object-left md:hidden" />
                    </div>
                    <div className="flex items-center gap-2">
                      <LanguageToggle />
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setLocation("/dashboard");
                        }}
                        data-testid="btn-exit-admin"
                      >
                        <ShieldOff aria-hidden="true" />
                        <span className="max-sm:sr-only">{t("Exit Admin")}</span>
                      </Button>
                    </div>
                  </header>
                  <WorkspaceInvitations />
                  <main className="flex flex-1 flex-col overflow-hidden rounded-t-2xl border-t border-card-border bg-background md:rounded-2xl md:border">
                    <Suspense fallback={<ContentSuspenseFallback />}>
                      {isCompanyDirectory ? <WorkspacesPage administration /> : <AdminPage initialTab={adminTab} />}
                    </Suspense>
                  </main>
                </div>
              </div>
            </SidebarProvider>
            {!company && <LazyPostCreatorDialogMount />}
            {!company && <LazyPostViewerDialogMount />}
          </PostViewerProvider>
        </PostCreatorProvider>
      </>
    );
  }

  if (company && location === "/workspace-settings") {
    return <Redirect to="/settings" replace />;
  }
  if (company && !["/dashboard", "/trash", "/autopilot", "/settings", "/simulagol"].includes(location)) {
    return <Redirect to="/dashboard" replace />;
  }
  if (brand && location === "/workspaces") {
    return <Redirect to="/dashboard" replace />;
  }

  const layout = (
    <>
      <Seo
        title={getPrivatePageTitle(location, appName)}
        description={privateDescription}
        path={location}
        noindex
      />
      <SidebarProvider style={style as React.CSSProperties}>
        <div className="bg-sidebar flex h-dvh w-full">
          <AppSidebar />
          <div className="flex min-w-0 flex-1 flex-col md:pb-2 md:pr-2 md:peer-data-[state=collapsed]:pl-2">
            <header className="flex h-14 flex-shrink-0 items-center justify-between gap-2 px-4 text-white md:h-12 md:px-2">
              <div className="flex items-center gap-3">
                <SidebarTrigger className="text-muted-foreground hover:bg-white/5" data-testid="button-sidebar-toggle" />
                <img src={appLogoUrl || "/logo.svg"} alt={appName} className="h-6 w-auto max-w-36 object-contain object-left md:hidden" />
              </div>
              <div className="flex items-center gap-2">
                <LanguageToggle />
                {profile.is_admin && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setLocation("/admin/dashboard");
                    }}
                    data-testid="btn-admin-panel"
                  >
                    <Shield aria-hidden="true" />
                    <span className="max-sm:sr-only">{t("Admin Panel")}</span>
                  </Button>
                )}
              </div>
            </header>
            <WorkspaceInvitations />
            <main className="flex flex-1 flex-col overflow-hidden rounded-t-2xl border-t border-card-border bg-background md:rounded-2xl md:border">
              <Suspense fallback={<ContentSuspenseFallback />}>
                {company && location === "/simulagol" ? (
                  <SimulaGolEditorialPage key={company.id} />
                ) : company && location === "/settings" ? (
                  <WorkspaceSettingsPage key={company.id} workspace={company} />
                ) : company && location === "/autopilot" ? (
                  <WorkspaceAutopilotPage key={company.id} workspace={company} />
                ) : company ? (
                  <WorkspacePostsPage key={`${company.id}:${location}`} workspace={company} trash={location === "/trash"} />
                ) : location === "/workspaces" ? (
                  <WorkspacesPage />
                ) : (
                  <Switch>
                    <Route path="/dashboard" component={PostsPage} />
                    <Route path="/trash" component={TrashPage} />
                    <Route path="/autopilot" component={AutopilotPage} />
                    <Route path="/simulagol" component={SimulaGolEditorialPage} />
                    <Route path="/posts">
                      <Redirect to="/dashboard" />
                    </Route>
                    <Route path="/settings" component={SettingsPage} />
                    <Route path="/credits">
                      <Redirect to="/billing" />
                    </Route>
                    <Route path="/billing" component={AdminBillingRedirect} />
                    <Route path="/affiliate" component={AffiliateDashboardPage} />
                    <Route path="/admin">
                      <Redirect to="/dashboard" />
                    </Route>
                    <Route>
                      <Redirect to="/dashboard" />
                    </Route>
                  </Switch>
                )}
              </Suspense>
            </main>
          </div>
        </div>
      </SidebarProvider>
    </>
  );

  if (company) return <PostCreatorProvider key={company.id}>{layout}</PostCreatorProvider>;
  if (workspaceOnly) return layout;

  return (
    <PostCreatorProvider>
      <PostViewerProvider>
        {layout}
        <LazyPostCreatorDialogMount />
        <LazyPostViewerDialogMount />
      </PostViewerProvider>
    </PostCreatorProvider>
  );
}

function LoginRoute() {
  const { user, loading } = useAuth();
  const { settings } = useAppSettings();
  const { openDialog, closeDialog, isOpen } = useAuthDialog();
  const [, setLocation] = useLocation();
  const appName = settings?.app_name || "";
  const description =
    settings?.app_description ||
    settings?.meta_description ||
    undefined;
  const openedRef = useRef(false);

  const searchParams = new URLSearchParams(window.location.search);
  const requestedTab = searchParams.get("tab");
  const redirectParam = searchParams.get("redirect");
  const hashParams = new URLSearchParams(
    window.location.hash.startsWith("#")
      ? window.location.hash.slice(1)
      : window.location.hash
  );
  const isRecoveryFlow = requestedTab === "reset" || hashParams.get("type") === "recovery";

  // Already signed in (this page also mounts again right after a sign-in): never offer the window.
  const signedIn = !!user && !isRecoveryFlow;
  useEffect(() => {
    if (signedIn) closeDialog();
  }, [signedIn, closeDialog]);

  useEffect(() => {
    if (loading || signedIn || openedRef.current) return;

    const initialTab: AuthDialogTab = isRecoveryFlow
      ? "reset"
      : requestedTab === "signup"
        ? "signup"
        : "signin";
    openDialog(initialTab, redirectParam || undefined);
    openedRef.current = true;
  }, [loading, signedIn, isRecoveryFlow, requestedTab, redirectParam, openDialog]);

  useEffect(() => {
    if (!isOpen && openedRef.current && appPath() === "/login") {
      const timer = setTimeout(() => {
        setLocation("/");
      }, 200);
      return () => clearTimeout(timer);
    }
  }, [isOpen, setLocation]);

  if (loading) {
    return (
      <>
        <Seo
          title={buildPageTitle("Sign In", appName)}
          description={description}
          path="/login"
          noindex
        />
        <PageLoader />
      </>
    );
  }

  if (user && !isRecoveryFlow) {
    const safeRedirect =
      redirectParam && redirectParam.startsWith("/") && !redirectParam.startsWith("//")
        ? redirectParam
        : "/dashboard";
    return <Redirect to={safeRedirect} />;
  }

  return (
    <>
      <Seo
        title={buildPageTitle("Sign In", appName)}
        description={description}
        path="/login"
        noindex
      />
      <div className="min-h-screen bg-background" />
    </>
  );
}

function AppRouter() {
  const [location, navigate] = useLocation();
  const { session, loading, accountFailed, retryAccount } = useAuth();
  const { t } = useTranslation();

  useEffect(() => {
    if (location !== "/" || loading || !session) return;
    const next = takeMcpGoogleReturn();
    if (next) navigate(next, { replace: true });
  }, [location, navigate, session, loading]);
  if (accountFailed && !["/terms", "/privacy"].includes(location)) return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6">
      <p role="alert">{t("Could not refresh account details.")}</p>
      <Button onClick={retryAccount}>{t("Retry")}</Button>
    </div>
  );

  return (
    <Suspense fallback={<FullScreenSuspenseFallback />}>
      <Switch>
        <Route path="/" component={LandingPage} />
        <Route path="/privacy" component={PrivacyPage} />
        <Route path="/terms" component={TermsPage} />
        <Route path="/login" component={LoginRoute} />
        <Route path="/mcp/authorize" component={McpAuthorizePage} />
        <Route path="/dashboard">
          <AppContent />
        </Route>
        <Route path="/workspaces">
          <AppContent />
        </Route>
        <Route path="/workspace-settings">
          <AppContent />
        </Route>
        <Route path="/posts">
          <AppContent />
        </Route>
        <Route path="/trash">
          <AppContent />
        </Route>
        <Route path="/autopilot">
          <AppContent />
        </Route>
        <Route path="/simulagol">
          <AppContent />
        </Route>
        <Route path="/settings">
          <AppContent />
        </Route>
        <Route path="/admin">
          <AppContent />
        </Route>
        <Route path="/admin/:tab">
          <AppContent />
        </Route>
        <Route path="/affiliate">
          <AppContent />
        </Route>
        <Route path="/credits">
          <AppContent />
        </Route>
        <Route path="/billing">
          <AppContent />
        </Route>
        <Route path="/onboarding">
          <AppContent />
        </Route>
        <Route>
          <Redirect to="/" />
        </Route>
      </Switch>
    </Suspense>
  );
}

function App() {
  useBackGuard();
  return (
    <Router base={APP_BASE} hook={useGuardedLocation}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <LanguageProvider>
            <ErrorBoundary>
              <AuthProvider>
                <AppSettingsProvider>
                  <AuthDialogProvider>
                    <AdminModeProvider>
                      <WorkspaceProvider>
                        <AppRouter />
                      </WorkspaceProvider>
                    </AdminModeProvider>
                    <LazyAuthDialogMount />
                  </AuthDialogProvider>
                  <Toaster />
                </AppSettingsProvider>
              </AuthProvider>
            </ErrorBoundary>
          </LanguageProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </Router>
  );
}

export default App;
