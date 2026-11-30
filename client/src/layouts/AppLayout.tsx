import { Link, useLocation } from "wouter";
import {
  Settings,
  LogOut,
  Rocket,
  ListChecks,
  Loader2,
  Shield,
  Lock,
  User,
  Bell,
  Users,
  Sparkles,
  Menu,
  X,
  Search,
  // v2 redesign icon swaps (PR-2 / A3):
  Gauge, // was LayoutDashboard for "Momentum"
  ListTree, // was Calendar for "Plans"
  Kanban, // was Network for "Roadmap"
  Milestone, // was GitCommitHorizontal for "Commit Mappings", now "Pull Requests"
  ExternalLink, // Integrations (sidebar + user menu)
  ChevronRight,
  ChevronsUpDown,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { WorkspaceSwitcher } from "@/components/WorkspaceSwitcher";
import { TeamSwitcher } from "@/components/TeamSwitcher";
import { useAuth } from "@/context/AuthContext";
import { BrandMark } from "@/components/public/BrandMark";
import { nudgeHref, nudgeState } from "@/lib/nudge-href";
import { usePaceNudges } from "@/hooks/use-pace-nudges";

import { NotificationsPopover } from "@/components/NotificationsPopover";
import { FeedbackPopover } from "@/components/FeedbackPopover";
import { editionNav, useNavWaiting, EditionBanners, SubscriptionMenuItem, UpgradeMenuItem, type EditionNavItem } from "@/edition";
import { lazy, Suspense, useState, useEffect, useRef } from "react";
import { TopbarSlotProvider, useTopbarSlotFilled } from "@/components/shell/TopbarSlot";
import { CommandPalette } from "@/components/shell/CommandPalette";
import { PaceFAB } from "@/components/pace/PaceFAB";
import { FirstTimeTour } from "@/components/onboarding/FirstTimeTour";
import { SurfaceCoachmarks } from "@/components/coachmarks/SurfaceCoachmarks";

import type { PaceChatRef } from "@/components/PaceChatWidget";

const PaceChatWidget = lazy(() => import("@/components/PaceChatWidget").then(m => ({ default: m.PaceChatWidget })));
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { PaceContext } from "./pace-context";
export { usePace } from "./pace-context";

/** Three groups, fifteen links on Cloud (spec section 5, D3 amended 2026-09-16:
 *  Sohaib put Integrations back in WORKSPACE, it was reachable only through
 *  Settings). The free items live here; the edition slots the paid ones in.
 *  Static - lives outside the component so it isn't rebuilt every render. */
type NavItem = Omit<EditionNavItem, "group" | "after">;
const FREE_NAV_GROUPS: { id: EditionNavItem["group"]; label: string; items: NavItem[] }[] = [
  { id: "overview", label: "OVERVIEW", items: [
    { label: "Momentum", icon: Gauge, href: "/dashboard/momentum" },
    { label: "Pace", icon: Sparkles, href: "/pace" },
  ]},
  { id: "strategy", label: "STRATEGY", items: [
    { label: "Plans", icon: ListTree, href: "/plans" },
    { label: "Roadmap", icon: Kanban, href: "/roadmap" },
    { label: "Initiatives", icon: Rocket, href: "/initiatives" },
    { label: "Tasks", icon: ListChecks, href: "/tasks" },
    // Once "Commit Mappings". The page now leads with pull requests by Key
    // Result, so the label says so. The address stays, for saved links.
    { label: "Pull Requests", icon: Milestone, href: "/commit-mappings" },
  ]},
  { id: "workspace", label: "WORKSPACE", items: [
    { label: "Team", icon: Users, href: "/dashboard/team" },
    { label: "Integrations", icon: ExternalLink, href: "/integrations" },
    { label: "Settings", icon: Settings, href: "/settings" },
  ]},
];

/** Puts each edition item after its `after` item (or first), in list order. */
function withEditionNav(groups: typeof FREE_NAV_GROUPS, extra: EditionNavItem[]) {
  return groups.map((g) => {
    const items = [...g.items];
    for (const { group, after, ...item } of extra) {
      if (group !== g.id) continue;
      items.splice(after === null ? 0 : items.findIndex((i) => i.href === after) + 1, 0, item);
    }
    return { ...g, items };
  });
}
const NAV_GROUPS = withEditionNav(FREE_NAV_GROUPS, editionNav);
const navItems = NAV_GROUPS.flatMap((g) => g.items);

export function AppLayout({ children }: { children: React.ReactNode }) {
  const [location, setLocation] = useLocation();
  const { user, isLoading, isAuthenticated, logout, currentWorkspace } = useAuth();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const paceRef = useRef<PaceChatRef>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const hamburgerRef = useRef<HTMLButtonElement>(null);

  const { data: nudgesData } = usePaceNudges({ workspaceId: currentWorkspace?.id, staleTime: 300_000 });
  const firstNudge = nudgesData?.nudges?.[0];
  const navWaiting = useNavWaiting();

  // useRef stores the latest open state so the keyboard listener stays stable
  // (no addEventListener/removeEventListener thrash on every flip). The
  // listener reads paletteOpenRef.current at fire time.
  const paletteOpenRef = useRef(isPaletteOpen);
  useEffect(() => {
    paletteOpenRef.current = isPaletteOpen;
  }, [isPaletteOpen]);

  // Global ⌘K listener (Cmd on Mac, Ctrl elsewhere). Empty-deps useEffect so
  // the listener stays stable for the lifetime of AppLayout.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        // Don't intercept when user is typing in a text input - let the browser
        // handle native ⌘K (e.g. URL clearing in a search input). BUT if the
        // palette is already open, ⌘K should still close it.
        const target = e.target as HTMLElement | null;
        const isEditableContext =
          !!target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable);
        if (isEditableContext && !paletteOpenRef.current) {
          return; // Let the browser handle it.
        }
        e.preventDefault();
        setIsPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // Redirect to login if not authenticated
  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      setLocation("/login");
    }
  }, [isLoading, isAuthenticated, setLocation]);

  // Close mobile menu on navigation
  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [location]);

  // Escape closes the drawer and returns focus to the hamburger that opened
  // it - only listens while the drawer is actually open.
  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsMobileMenuOpen(false);
        hamburgerRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isMobileMenuOpen]);

  // Flags the drawer's open state on <body> so PaceFAB (useOverlayOpen) can
  // hide itself without a prop chain. A shadcn Sheet sets the same flag on
  // its own mount/unmount (components/ui/sheet.tsx).
  // ponytail: a shared boolean, not a refcount - if a Sheet and the drawer
  // are ever open at once, whichever closes first clears the flag for both.
  // Upgrade to a counter if that combination becomes real.
  useEffect(() => {
    document.body.dataset.overlayOpen = isMobileMenuOpen ? "1" : "0";
  }, [isMobileMenuOpen]);

  const openChat = (initialMessage?: string) => {
    if (paceRef.current) {
      paceRef.current.open(initialMessage);
    }
  };

  const handleLogout = async () => {
    await logout();
    setLocation("/login");
  };

  // Get user initials for avatar fallback
  const getUserInitials = () => {
    if (!user?.fullName) return "U";
    const names = user.fullName.split(" ");
    if (names.length >= 2) {
      return `${names[0][0]}${names[names.length - 1][0]}`.toUpperCase();
    }
    return names[0].slice(0, 2).toUpperCase();
  };

  // Get display name (first name or full name)
  const getDisplayName = () => {
    if (!user?.fullName) return "User";
    const names = user.fullName.split(" ");
    return `${names[0]} ${names.length > 1 ? names[names.length - 1][0] + "." : ""}`;
  };

  // Map a route path to its default fallback breadcrumb label. Used by the
  // empty-slot path in the topbar when a page hasn't mounted a TopbarSlot.
  const routeToLabel = (path: string): string => {
    // Deepest match wins: /pace/activity reads "Activity", not "Pace".
    const item = navItems
      .filter((n) => path === n.href || path.startsWith(n.href + "/"))
      .sort((a, b) => b.href.length - a.href.length)[0];
    if (item) return item.label;
    if (path.startsWith("/settings")) return "Settings";
    if (path.startsWith("/system-admin")) return "System Admin";
    if (path.startsWith("/privacy")) return "Privacy & Data";
    if (path === "/") return "Home";
    // Fallback: title-case the first segment.
    const seg = path.split("/").filter(Boolean)[0] ?? "Home";
    return seg.charAt(0).toUpperCase() + seg.slice(1);
  };

  // Portal target for the v2 redesign topbar slot. Pages compose
  // <TopbarSlot> to mount breadcrumbs / page-specific topbar UI here. The
  // `key={location}` on the target div re-mounts on each route change so
  // the old page's portal target is gone before the new page's mounts -
  // eliminates dual-mount flicker (E4).
  const [topbarTarget, setTopbarTarget] = useState<HTMLDivElement | null>(null);

  // Tab-traps focus inside the drawer while it's open as an off-canvas
  // modal. A no-op on desktop, where the same <aside> is a static docked
  // panel and Tab should leave it normally.
  const trapTab = (e: React.KeyboardEvent<HTMLElement>) => {
    if (!isMobileMenuOpen || e.key !== "Tab") return;
    const container = sidebarRef.current;
    if (!container) return;
    const focusables = container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // Show loading state while checking authentication
  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  // Don't render if not authenticated (will redirect)
  if (!isAuthenticated) {
    return null;
  }

  // The sidebar lists what the workspace's plan includes. A page it leaves
  // out still answers its address, with what the plan would add.
  const inPlan = (item: NavItem) => !item.feature || currentWorkspace?.features?.[item.feature] !== false;

  // Pick the single longest matching href so nested routes (e.g. /pace vs.
  // /pace/activity) never light up two nav items at once.
  const activeNavHref = navItems.reduce<string | null>((best, item) => {
    const matches =
      location === item.href ||
      (item.href !== "/dashboard/momentum" && location.startsWith(item.href + "/"));
    if (!matches) return best;
    return best === null || item.href.length > best.length ? item.href : best;
  }, null);

  return (
    <PaceContext.Provider value={{ openChat }}>
    <TopbarSlotProvider target={topbarTarget}>
    <div className="min-h-screen bg-background text-foreground flex">
      <a href="#content" className="skip-link">Skip to content</a>

      {isMobileMenuOpen && (
        <button
          type="button"
          className="scrim md:hidden"
          onClick={() => setIsMobileMenuOpen(false)}
          aria-hidden="true"
          tabIndex={-1}
        />
      )}

      {/* Sidebar - fixed on desktop, slide-out drawer on mobile */}
      <aside
        id="app-sidebar"
        data-testid="app-sidebar"
        ref={sidebarRef}
        className={cn(
          "side fixed inset-y-0 left-0 z-50 w-[216px] transition-transform duration-300 ease-in-out motion-reduce:transition-none",
          isMobileMenuOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0",
        )}
        onKeyDown={trapTab}
      >
        <Link href="/dashboard/momentum" asChild>
          <a href="/dashboard/momentum" className="flex items-center gap-2 px-2 py-1">
            <BrandMark size={20} withWordmark />
          </a>
        </Link>

        <WorkspaceSwitcher trigger="wsrow" />

        <nav className="flex-1 min-h-0 overflow-y-auto" aria-label="Primary">
          {NAV_GROUPS.map((g) => (
            <div key={g.id} data-testid={`nav-${g.id}`}>
              <div className="sidegroup">{g.label}</div>
              {g.items.filter(inPlan).map((item) => {
                const active = item.href === activeNavHref;
                const waiting = item.waitingLabel ? navWaiting : 0;
                return (
                  <Link key={item.href} href={item.href} asChild>
                    <a
                      href={item.href}
                      className={cn("navitem", active && "on")}
                      aria-current={active ? "page" : undefined}
                      data-tour-anchor={item.href === "/drift-radar" ? "drift-nav" : undefined}
                      aria-label={waiting > 0 ? item.waitingLabel?.(waiting) : undefined}
                    >
                      <item.icon size={15} className="ni" aria-hidden="true" />
                      {item.label}
                      {waiting > 0 && (
                        <span className="ml-auto font-mono text-(length:--step--1) text-(--ink-2)" data-testid="nav-waiting">
                          {waiting}
                        </span>
                      )}
                    </a>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        {location !== "/pace" && firstNudge && (
          <div className="nudge mx-1" data-testid="pace-nudge">
            <div className="eyebrow">PACE · {firstNudge.when}</div>
            <div className="body">{firstNudge.text}</div>
            <Link href={nudgeHref(firstNudge)} state={nudgeState(firstNudge)} asChild>
              <a href={nudgeHref(firstNudge)}>Review</a>
            </Link>
          </div>
        )}

        {/* User row - the drawer's bottom holds the nudge card and the user
            row (spec section 5) - a mobile user must be able to reach
            Sign out/Settings without the scrim covering the topbar avatar.
            Its own independent DropdownMenu (see the identical one in
            <header>) so it anchors here, not at the other trigger - two
            entry points to the same set of items (UserMenuItems below). */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button type="button" className="flex items-center gap-3 px-2 py-2 mt-1 rounded-lg hover:bg-muted transition-colors w-full text-left">
              <Avatar className="w-8 h-8 border border-border shrink-0">
                <AvatarImage src={user?.avatarUrl || undefined} alt="" />
                <AvatarFallback>{getUserInitials()}</AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-foreground truncate">{getDisplayName()}</div>
                <div className="text-xs text-muted-foreground truncate">{user?.email}</div>
              </div>
              <ChevronsUpDown size={14} className="text-muted-foreground shrink-0" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>

          <DropdownMenuContent
            side="top"
            align="start"
            sideOffset={8}
            className="w-64 p-2 bg-card/95 backdrop-blur-sm border border-border rounded-2xl shadow-(--lift-2)"
          >
            <UserMenuItems currentWorkspace={currentWorkspace} isSystemAdmin={user?.isSystemAdmin} onLogout={handleLogout} />
          </DropdownMenuContent>
        </DropdownMenu>
      </aside>

      {/* Right column - topbar + main content, offset past the fixed sidebar */}
      <div className="flex-1 min-w-0 min-h-screen flex flex-col md:ml-[216px]">
        <EditionBanners />

        {/* role="banner" needs header as a non-landmark's child - it must
            NOT be nested inside <main>/<aside>/<nav>/<section>, or the
            implicit ARIA mapping drops the role. */}
        <header data-tour-anchor="topbar" className="topbar sticky top-0 z-30" role="banner">
          <button
            ref={hamburgerRef}
            type="button"
            className="md:hidden iconbtn"
            onClick={() => setIsMobileMenuOpen((v) => !v)}
            aria-label={isMobileMenuOpen ? "Close menu" : "Open menu"}
            aria-expanded={isMobileMenuOpen}
            aria-controls="app-sidebar"
          >
            {isMobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>

          <TopbarFallback location={location} routeToLabel={routeToLabel} />
          {/* min-w-0: a flex item's floor is its min-content, so without it
              a long crumb widened the bar past the phone (measured 732px at
              393) and the consumer's own `truncate` never fired. */}
          <div
            ref={setTopbarTarget}
            key={location}
            className="flex-1 min-w-0"
            data-testid="topbar-slot-target"
          />

          <TeamSwitcher />

          <button
            type="button"
            onClick={() => setIsPaletteOpen(true)}
            aria-label="Open command palette (⌘K)"
            className="hidden md:inline-flex iconbtn"
          >
            <Search size={14} aria-hidden="true" />
          </button>

          <NotificationsPopover />

          {/* Topbar mirror of the sidebar user row - its own independent
              DropdownMenu (see UserMenuItems) so it anchors here, at the
              button that was actually clicked, not at the sidebar trigger. */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" className="rounded-full" aria-label={getDisplayName()}>
                <Avatar className="w-7 h-7 border border-border">
                  <AvatarImage src={user?.avatarUrl || undefined} alt="" />
                  <AvatarFallback>{getUserInitials()}</AvatarFallback>
                </Avatar>
              </button>
            </DropdownMenuTrigger>

            <DropdownMenuContent
              side="bottom"
              align="end"
              sideOffset={8}
              className="w-64 p-2 bg-card/95 backdrop-blur-sm border border-border rounded-2xl shadow-(--lift-2)"
            >
              <UserMenuItems currentWorkspace={currentWorkspace} isSystemAdmin={user?.isSystemAdmin} onLogout={handleLogout} />
            </DropdownMenuContent>
          </DropdownMenu>
        </header>

        <main id="main" className="flex-1 min-w-0 flex flex-col" {...(isMobileMenuOpen ? { inert: true } : {})}>
          <div id="content" className="content container max-w-7xl mx-auto p-4 md:p-8 flex-1">
            {children}
          </div>
        </main>
      </div>

      {/* ⌘K command palette - mounted at root so it overlays the entire app. */}
      <CommandPalette open={isPaletteOpen} onOpenChange={setIsPaletteOpen} features={currentWorkspace?.features} />

      {/* v2 redesign FAB - replaces the floating button inside PaceChatWidget.
          PaceChatWidget keeps its slide-up panel; we just hide its own trigger. */}
      <PaceFAB />

      {/* Global Pace Chat Widget - hideTrigger=true so PaceFAB owns the open action */}
      <Suspense fallback={null}>
        <PaceChatWidget ref={paceRef} hideTrigger />
      </Suspense>

      {/* A7 first-time product tour. Self-gated on workspace.onboardingCompleted
          + user.tourCompletedAt + location === '/dashboard'. */}
      <FirstTimeTour />
      <SurfaceCoachmarks />
    </div>
    </TopbarSlotProvider>
    </PaceContext.Provider>
  );
}

/**
 * The user menu's entries - shared by the two independent Radix
 * DropdownMenus that each anchor at their own trigger (the sidebar row and
 * the topbar avatar). One set of entries, two Trigger/Content instances -
 * a controlled single Root with two buttons was tried first, but Radix
 * positions DropdownMenuContent off whichever element is the real Trigger,
 * so the menu opened hundreds of px from whichever button wasn't it.
 */
function UserMenuItems({
  currentWorkspace,
  isSystemAdmin,
  onLogout,
}: {
  currentWorkspace: { plan?: string } | null;
  isSystemAdmin?: boolean;
  onLogout: () => void;
}) {
  return (
    <>
      {/* Profile */}
      <DropdownMenuItem asChild>
        <Link href="/settings?section=profile">
          <div className="flex items-center gap-3 p-3 hover:bg-muted rounded-xl transition-all duration-200 cursor-pointer w-full">
            <User className="w-4 h-4 text-muted-foreground" />
            <span className="text-sm font-medium text-foreground">Profile</span>
          </div>
        </Link>
      </DropdownMenuItem>

      {/* Privacy & Data */}
      <DropdownMenuItem asChild>
        <Link href="/privacy">
          <div className="flex items-center gap-3 p-3 hover:bg-muted rounded-xl transition-all duration-200 cursor-pointer w-full">
            <Shield className="w-4 h-4 text-muted-foreground" />
            <span className="text-sm font-medium text-foreground">Privacy &amp; Data</span>
          </div>
        </Link>
      </DropdownMenuItem>

      <SubscriptionMenuItem plan={currentWorkspace?.plan} />

      {/* Team Members */}
      <DropdownMenuItem asChild>
        <Link href="/settings?section=team-members">
          <div className="flex items-center gap-3 p-3 hover:bg-muted rounded-xl transition-all duration-200 cursor-pointer w-full">
            <Users className="w-4 h-4 text-muted-foreground" />
            <span className="text-sm font-medium text-foreground">Team Members</span>
          </div>
        </Link>
      </DropdownMenuItem>

      {/* Notifications */}
      <DropdownMenuItem asChild>
        <Link href="/settings?section=notifications">
          <div className="flex items-center gap-3 p-3 hover:bg-muted rounded-xl transition-all duration-200 cursor-pointer w-full">
            <Bell className="w-4 h-4 text-muted-foreground" />
            <span className="text-sm font-medium text-foreground">Notifications</span>
          </div>
        </Link>
      </DropdownMenuItem>

      {/* Security */}
      <DropdownMenuItem asChild>
        <Link href="/settings?section=security">
          <div className="flex items-center gap-3 p-3 hover:bg-muted rounded-xl transition-all duration-200 cursor-pointer w-full">
            <Lock className="w-4 h-4 text-muted-foreground" />
            <span className="text-sm font-medium text-foreground">Security</span>
          </div>
        </Link>
      </DropdownMenuItem>

      {/* Integrations (its sidebar nav item was retired, T8) */}
      <DropdownMenuItem asChild>
        <Link href="/integrations">
          <div className="flex items-center gap-3 p-3 hover:bg-muted rounded-xl transition-all duration-200 cursor-pointer w-full">
            <ExternalLink className="w-4 h-4 text-muted-foreground" />
            <span className="text-sm font-medium text-foreground">Integrations</span>
          </div>
        </Link>
      </DropdownMenuItem>

      {/* Settings */}
      <DropdownMenuItem asChild>
        <Link href="/settings">
          <div className="flex items-center gap-3 p-3 hover:bg-muted rounded-xl transition-all duration-200 cursor-pointer w-full">
            <Settings className="w-4 h-4 text-muted-foreground" />
            <span className="text-sm font-medium text-foreground">Settings</span>
          </div>
        </Link>
      </DropdownMenuItem>

      {/* System Admin (if applicable) */}
      {isSystemAdmin && (
        <DropdownMenuItem asChild>
          <Link href="/system-admin">
            <div className="flex items-center gap-3 p-3 hover:bg-muted rounded-xl transition-all duration-200 cursor-pointer w-full">
              <Shield className="w-4 h-4 text-(--caution)" />
              <span className="text-sm font-medium text-(--caution)">System Admin</span>
            </div>
          </Link>
        </DropdownMenuItem>
      )}

      <DropdownMenuSeparator className="my-2" />

      <FeedbackPopover asMenuItem />

      <UpgradeMenuItem />

      {/* Sign Out */}
      <DropdownMenuItem asChild>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center gap-3 p-3 bg-(--drift-tint) hover:bg-(--drift-rule) rounded-xl transition-all duration-200 cursor-pointer"
        >
          <LogOut className="w-4 h-4 text-(--drift)" />
          <span className="text-sm font-medium text-(--drift)">Sign Out</span>
        </button>
      </DropdownMenuItem>
    </>
  );
}

/**
 * Default breadcrumb that fills the topbar's left rail when no page has
 * mounted a `<TopbarSlot>`. Mirrors the design's empty-slot fallback:
 * `Home › <route-derived label>`.
 */
function TopbarFallback({
  location,
  routeToLabel,
}: {
  location: string;
  routeToLabel: (path: string) => string;
}) {
  const filled = useTopbarSlotFilled();
  if (filled) return null;
  return (
    <nav aria-label="Breadcrumb" className="hidden md:flex items-center gap-2">
      <Link href="/dashboard" asChild>
        <a href="/dashboard" className="crumb">Home</a>
      </Link>
      <ChevronRight size={14} className="crumb" aria-hidden="true" />
      <span aria-current="page" className="crumb" style={{ fontWeight: 500 }}>
        {routeToLabel(location)}
      </span>
    </nav>
  );
}
