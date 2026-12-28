import { lazy, Suspense, useEffect } from "react";
import { Switch, Route, Redirect } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as SonnerToaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { AppRoute } from "@/layouts/AppRoute";
import { analyticsKey, editionRoutes, UpgradePrompt } from "@/edition-shell";
import { isPrivatePage } from "@/lib/private-pages";
import { SHARED_REPORT_PATH } from "@shared/shared-report";
import { SHARED_ROADMAP_PATH } from "@shared/shared-roadmap";
import posthog from "posthog-js";
import * as Sentry from "@sentry/react";

// Neither PostHog nor Sentry starts on a private page (lib/private-pages.ts).
// A link to one is always a full page load, so this runs before anything is sent.
const privatePage = typeof window !== "undefined" && isPrivatePage(window.location.pathname);

// Initialize PostHog only when the edition names a project.
if (typeof window !== "undefined" && analyticsKey && !privatePage) {
  posthog.init(analyticsKey, {
    api_host: "https://eu.i.posthog.com",
    capture_pageview: true,
    capture_pageleave: true,
    autocapture: true,
    // No survey runs (the project's remote config said surveys: false on
    // 2026-12-01); this keeps the surveys script off. Remove it to run one.
    disable_surveys: true,
  });
}

// Initialize Sentry - no-ops when VITE_SENTRY_DSN is unset, so the build
// stays safe in environments where Sentry isn't configured yet.
if (typeof window !== "undefined" && import.meta.env.VITE_SENTRY_DSN && !privatePage) {
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN as string,
    environment: import.meta.env.MODE,
    tracesSampleRate: 0.1,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 1.0,
    integrations: [Sentry.browserTracingIntegration()],
  });
  // Replay comes from Sentry's CDN after load, not in the entry chunk (about 50 KB gzip).
  // An error in the first moments has no replay; the error itself is still sent.
  window.addEventListener("load", () => {
    Sentry.lazyLoadIntegration("replayIntegration")
      .then((replayIntegration) => Sentry.addIntegration(replayIntegration()))
      .catch(() => {}); // blocked CDN: errors still report, just without a replay
  }, { once: true });
}

// Lazy-load all route pages for code splitting
const NotFound = lazy(() => import("@/pages/not-found"));
const Login = lazy(() => import("@/pages/auth/Login"));
const Signup = lazy(() => import("@/pages/auth/Signup"));
const MomentumPage = lazy(() => import("@/pages/dashboard/MomentumPage"));
const TeamDashboardPage = lazy(() => import("@/pages/dashboard/TeamDashboardPage"));
const Integrations = lazy(() => import("@/pages/dashboard/Integrations"));
const Roadmap = lazy(() => import("@/pages/dashboard/Roadmap"));
const RoadmapPlanning = lazy(() => import("@/pages/dashboard/RoadmapPlanning"));
const Roadmaps = lazy(() => import("@/pages/dashboard/Roadmaps"));
const Settings = lazy(() => import("@/pages/dashboard/Settings"));
const Onboarding = lazy(() => import("@/pages/onboarding/Onboarding"));
const QuickStart = lazy(() => import("@/pages/onboarding/QuickStart"));
const PlanList = lazy(() => import("@/pages/dashboard/PlanList"));
const PlanDetail = lazy(() => import("@/pages/dashboard/PlanDetail"));
const Blockers = lazy(() => import("@/pages/dashboard/Blockers"));
const Initiatives = lazy(() => import("@/pages/dashboard/Initiatives"));
const InitiativeDetail = lazy(() => import("@/pages/dashboard/InitiativeDetail"));
const Tasks = lazy(() => import("@/pages/dashboard/Tasks"));
const TaskDetail = lazy(() => import("@/pages/dashboard/TaskDetail"));
const SystemAdmin = lazy(() => import("@/pages/SystemAdmin"));
const AcceptInvitation = lazy(() => import("@/pages/auth/AcceptInvitation"));
const SharedReport = lazy(() => import("@/pages/SharedReport"));
const SharedRoadmap = lazy(() => import("@/pages/SharedRoadmap"));
const VerifyEmail = lazy(() => import("@/pages/auth/VerifyEmail"));
const ForgotPassword = lazy(() => import("@/pages/auth/ForgotPassword"));
const ResetPassword = lazy(() => import("@/pages/auth/ResetPassword"));
const GithubCallback = lazy(() => import("@/pages/auth/GithubCallback"));
const GoogleCallback = lazy(() => import("@/pages/auth/GoogleCallback"));
const PrivacyAudit = lazy(() => import("@/pages/PrivacyAudit"));
const PaceSuggestions = lazy(() => import("@/pages/PaceSuggestions"));
const PrivacyPosture = lazy(() => import("@/pages/PrivacyPosture"));
const PaceChat = lazy(() => import("@/pages/PaceChat"));
const PaceInsightsPage = lazy(() => import("@/pages/PaceInsightsPage"));

/** "/" without the marketing site: straight to the app, or to sign in. */
function RootRedirect() {
  const isAuthed = typeof window !== "undefined" && !!localStorage.getItem("accessToken");
  return <Redirect to={isAuthed ? "/dashboard/momentum" : "/login"} />;
}

function PageLoader() {
  return <div className="min-h-dvh bg-(--paper)" aria-busy="true" />;
}

/** Every page with the app shell is an AppRoute: the shell mounts once, not per page. */
export function Router() {
  return (
    <Switch>
      {/* Paid routes first, so the paid "/" and "/integrations" win. */}
      {editionRoutes}
      <Route path="/" component={RootRedirect} />
      <Route path="/login" component={Login} />
      <Route path="/signup" component={Signup} />
      <Route path="/invitations/:token" component={AcceptInvitation} />
      <Route path={SHARED_REPORT_PATH} component={SharedReport} />
      <Route path={SHARED_ROADMAP_PATH} component={SharedRoadmap} />
      <Route path="/verify-email" component={VerifyEmail} />
      <Route path="/forgot-password" component={ForgotPassword} />
      <Route path="/reset-password" component={ResetPassword} />
      <Route path="/auth/github/callback" component={GithubCallback} />
      <Route path="/auth/google/callback" component={GoogleCallback} />
      <Route path="/system-admin" component={SystemAdmin} />
      <Route path="/onboarding" component={Onboarding} />
      <Route path="/onboarding/goals" component={QuickStart} />
      {/* Dashboard v3: /dashboard redirects to /dashboard/momentum. The legacy
          /dashboard/strategy URL is preserved as a redirect so any external
          links / bookmarks continue to land on the new Momentum surface. */}
      <Route path="/dashboard" component={() => <Redirect to="/dashboard/momentum" />} />
      <Route path="/dashboard/strategy" component={() => <Redirect to="/dashboard/momentum" />} />
      <AppRoute path="/dashboard/momentum" component={MomentumPage} />
      <AppRoute path="/dashboard/team" component={TeamDashboardPage} />
      <AppRoute path="/integrations" component={Integrations} />
      <AppRoute path="/roadmap" component={Roadmaps} />
      <AppRoute path="/roadmap/planning" component={RoadmapPlanning} />
      <AppRoute path="/roadmap/:id" component={Roadmap} />
      <AppRoute path="/settings" component={Settings} />
      <AppRoute path="/plans" component={PlanList} />
      <AppRoute path="/plans/:id" component={PlanDetail} />
      <AppRoute path="/blockers" component={Blockers} />
      <AppRoute path="/initiatives" component={Initiatives} />
      <AppRoute path="/initiatives/:id" component={InitiativeDetail} />
      <AppRoute path="/tasks" component={Tasks} />
      <AppRoute path="/tasks/:key" component={TaskDetail} />
      <AppRoute path="/drift-radar/blockers" component={Blockers} />
      <AppRoute path="/privacy" component={PrivacyAudit} />
      <Route path="/privacy-posture" component={PrivacyPosture} />
      <AppRoute path="/commit-mappings" component={PaceSuggestions} />
      <AppRoute path="/pace/insights" component={PaceInsightsPage} />
      <AppRoute path="/pace" component={PaceChat} />

      <Route component={NotFound} />
    </Switch>
  );
}

function PostHogIdentify() {
  const { user, currentWorkspace } = useAuth();

  useEffect(() => {
    if (user) {
      posthog.identify(user.id, {
        email: user.email,
        name: user.fullName,
        jobTitle: user.jobTitle,
      });
      Sentry.setUser({ id: user.id, email: user.email });
      if (currentWorkspace) {
        posthog.group("workspace", currentWorkspace.id, {
          name: currentWorkspace.name,
          plan: currentWorkspace.plan,
        });
        Sentry.setTag("workspace_id", currentWorkspace.id);
        Sentry.setTag("workspace_plan", currentWorkspace.plan ?? "unknown");
      }
    } else {
      posthog.reset();
      Sentry.setUser(null);
    }
  }, [user, currentWorkspace]);

  return null;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <PostHogIdentify />
          <Toaster />
          <SonnerToaster theme="light" />
          <UpgradePrompt />
          <Suspense fallback={<PageLoader />}>
            <ErrorBoundary>
              <Router />
            </ErrorBoundary>
          </Suspense>
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
