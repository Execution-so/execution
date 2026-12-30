import { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { apiRequest } from "@/lib/queryClient";

interface User {
  id: string;
  email: string;
  fullName: string;
  jobTitle: string | null;
  avatarUrl: string | null;
  status: string;
  emailVerified: boolean;
  isSystemAdmin: boolean;
  // v2 redesign user prefs (PR-2). All nullable; null means "use the default".
  tourCompletedAt?: string | null;
  density?: "compact" | "comfortable" | "spacious" | null;
  defaultView?: string | null;
  timezone?: string | null;
  lastVisitDismissedAt?: string | null;
  notificationsNudgeDismissedAt?: string | null;
  coachmarksSeen?: Record<string, string | null>;
  // Existing dashboard prefs:
  dashboardDefault?: string | null;
  dashboardAttentionSlots?: string | null;
  // Server-tracked sign-in timestamp; powers SinceLastVisitStrip on Momentum.
  lastLoginAt?: string | null;
}

interface Workspace {
  id: string;
  name: string;
  slug: string;
  avatarUrl: string | null;
  plan: string;
  role: string;
  subscriptionTier?: string;
  /** Tier features as the server resolves them (self-host aware). */
  features?: Record<string, boolean>;
  /** How many teams the tier allows, the default one included. -1 is unlimited. */
  maxTeams?: number;
  monthlyTokenBudget?: number;
  monthlyTokensUsed?: number;
  trialEndsAt?: string | null;
  trialConverted?: boolean;
  onboardingCompleted?: boolean;
  defaultCheckinCadence?: string;
}

interface TeamInfo {
  id: string;
  name: string;
  color: string | null;
  isDefault: boolean;
}

interface AuthContextType {
  user: User | null;
  workspaces: Workspace[];
  currentWorkspace: Workspace | null;
  activeTeamId: string | null;
  workspaceTeams: TeamInfo[];
  myTeams: TeamInfo[];
  accessToken: string | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<{ accessToken: string }>;
  signup: (data: SignupData) => Promise<{ accessToken: string }>;
  logout: () => Promise<void>;
  setCurrentWorkspace: (workspace: Workspace) => void;
  setActiveTeamId: (id: string | null) => void;
  refreshWorkspaces: () => Promise<void>;
  refreshTeams: () => Promise<void>;
  refreshUser: () => Promise<void>;
  /** Adopts a fresh pair the server issued in place of this session's (a password change ends every other). */
  replaceTokens: (tokens: { accessToken: string; refreshToken: string }) => void;
}

interface SignupData {
  email: string;
  password: string;
  fullName: string;
  jobTitle?: string;
  workspaceName?: string;
  invitationCode: string;
}

/** localStorage value for an explicit "all teams" choice (activeTeamId === null). */
const ALL_TEAMS_SENTINEL = "__all__";

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [currentWorkspace, setCurrentWorkspaceState] = useState<Workspace | null>(null);
  const [activeTeamId, setActiveTeamIdState] = useState<string | null>(() => {
    const saved = localStorage.getItem("activeTeamId");
    return saved === ALL_TEAMS_SENTINEL ? null : saved;
  });
  const [workspaceTeams, setWorkspaceTeams] = useState<TeamInfo[]>([]);
  const [myTeams, setMyTeams] = useState<TeamInfo[]>([]);
  const [accessToken, setAccessToken] = useState<string | null>(() => {
    return localStorage.getItem("accessToken");
  });
  const [isLoading, setIsLoading] = useState(true);

  // Check auth status on mount
  useEffect(() => {
    checkAuth();
  }, []);

  async function checkAuth() {
    const token = localStorage.getItem("accessToken");
    if (!token) {
      setIsLoading(false);
      return;
    }

    try {
      const response = await fetch("/api/auth/me", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        credentials: "include",
      });

      if (response.ok) {
        const { data } = await response.json();
        setUser(data.user);
        setWorkspaces(data.workspaces || []);
        setAccessToken(token);

        // Set first workspace as current if none selected
        const savedWorkspaceId = localStorage.getItem("currentWorkspaceId");
        if (data.workspaces?.length > 0) {
          const savedWorkspace = data.workspaces.find((w: Workspace) => w.id === savedWorkspaceId);
          setCurrentWorkspaceState(savedWorkspace || data.workspaces[0]);
        }
      } else {
        // Token invalid, clear it
        localStorage.removeItem("accessToken");
        localStorage.removeItem("refreshToken");
        setAccessToken(null);
      }
    } catch (error) {
      console.error("Auth check failed:", error);
    } finally {
      setIsLoading(false);
    }
  }

  async function login(email: string, password: string) {
    const response = await apiRequest("POST", "/api/auth/login", { email, password });
    const body = await response.json();

    if (!response.ok) {
      throw new Error(body.error || "Login failed");
    }
    const data = body.data;

    // Store tokens
    localStorage.setItem("accessToken", data.accessToken);
    localStorage.setItem("refreshToken", data.refreshToken);

    setUser(data.user);
    setWorkspaces(data.workspaces || []);
    setAccessToken(data.accessToken);

    // Set workspace - prefer saved preference, then first in list
    if (data.workspaces?.length > 0) {
      const savedId = localStorage.getItem("currentWorkspaceId");
      const savedWs = savedId ? data.workspaces.find((w: Workspace) => w.id === savedId) : null;
      const ws = savedWs || data.workspaces[0];
      setCurrentWorkspaceState(ws);
      localStorage.setItem("currentWorkspaceId", ws.id);
    }

    return { accessToken: data.accessToken };
  }

  async function signup(signupData: SignupData) {
    const response = await apiRequest("POST", "/api/auth/signup", signupData);
    const body = await response.json();

    if (!response.ok) {
      throw new Error(body.message || body.error || "Signup failed");
    }
    const data = body.data;

    // Store tokens
    localStorage.setItem("accessToken", data.accessToken);
    localStorage.setItem("refreshToken", data.refreshToken);

    setUser(data.user);
    setAccessToken(data.accessToken);

    // If workspace was created during signup
    if (data.workspace) {
      setWorkspaces([data.workspace]);
      setCurrentWorkspaceState(data.workspace);
      localStorage.setItem("currentWorkspaceId", data.workspace.id);
    }

    return { accessToken: data.accessToken };
  }

  function replaceTokens(tokens: { accessToken: string; refreshToken: string }) {
    localStorage.setItem("accessToken", tokens.accessToken);
    localStorage.setItem("refreshToken", tokens.refreshToken);
    setAccessToken(tokens.accessToken);
  }

  async function logout() {
    try {
      const refreshToken = localStorage.getItem("refreshToken");
      await apiRequest("POST", "/api/auth/logout", refreshToken ? { refreshToken } : {});
    } catch (error) {
      // Continue with local logout even if server fails
    }

    localStorage.removeItem("accessToken");
    localStorage.removeItem("refreshToken");
    localStorage.removeItem("currentWorkspaceId");
    localStorage.removeItem("activeTeamId");

    setUser(null);
    setWorkspaces([]);
    setCurrentWorkspaceState(null);
    setActiveTeamIdState(null);
    setWorkspaceTeams([]);
    setMyTeams([]);
    setAccessToken(null);
  }

  function setCurrentWorkspace(workspace: Workspace) {
    setCurrentWorkspaceState(workspace);
    localStorage.setItem("currentWorkspaceId", workspace.id);
  }

  async function refreshWorkspaces() {
    if (!accessToken) return;

    try {
      const response = await fetch("/api/workspaces", {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        credentials: "include",
      });

      if (response.ok) {
        const { data } = await response.json();
        setWorkspaces(data.workspaces || []);
      }
    } catch (error) {
      console.error("Failed to refresh workspaces:", error);
    }
  }

  async function refreshUser() {
    if (!accessToken) return;
    try {
      const response = await fetch("/api/auth/me", {
        headers: { Authorization: `Bearer ${accessToken}` },
        credentials: "include",
      });
      if (response.ok) {
        const { data } = await response.json();
        setUser(data.user);

        // Re-sync workspaces + currentWorkspace so server-side mutations
        // (e.g. workspace.paceEnabled toggle) reflect immediately in UI.
        if (Array.isArray(data.workspaces)) {
          setWorkspaces(data.workspaces);
          setCurrentWorkspaceState((prev) => {
            if (!prev) return data.workspaces[0] ?? null;
            // Preserve the user's selected workspace, but with fresh fields.
            const fresh = data.workspaces.find((w: Workspace) => w.id === prev.id);
            return fresh ?? prev;
          });
        }
      }
    } catch (error) {
      console.error("Failed to refresh user:", error);
    }
  }

  async function refreshTeams() {
    if (!accessToken || !currentWorkspace) return;

    try {
      const headers = {
        Authorization: `Bearer ${accessToken}`,
      };
      const [wsResponse, myResponse] = await Promise.all([
        fetch(`/api/workspaces/${currentWorkspace.id}/teams`, {
          headers,
          credentials: "include",
        }),
        fetch(`/api/workspaces/${currentWorkspace.id}/me/teams`, {
          headers,
          credentials: "include",
        }),
      ]);

      let teamList: TeamInfo[] = [];
      if (wsResponse.ok) {
        const { data } = await wsResponse.json();
        teamList = (data.teams || []).map((t: any) => ({
          id: t.id,
          name: t.name,
          color: t.color,
          isDefault: t.isDefault,
        }));
        setWorkspaceTeams(teamList);
      }

      if (myResponse.ok) {
        const { data } = await myResponse.json();
        const myList: TeamInfo[] = (data.teams || []).map((t: any) => ({
          id: t.id,
          name: t.name,
          color: t.color,
          isDefault: t.isDefault,
        }));
        setMyTeams(myList);
      }

      // Default to Company team if no active team set or saved team is invalid.
      // An explicit "all teams" choice (sentinel) is kept as null, not reset.
      const savedTeamId = localStorage.getItem("activeTeamId");
      const defaultTeam = teamList.find((t: TeamInfo) => t.isDefault);
      if (savedTeamId === ALL_TEAMS_SENTINEL) {
        setActiveTeamIdState(null);
      } else if (!savedTeamId || !teamList.find((t: TeamInfo) => t.id === savedTeamId)) {
        const fallbackId = defaultTeam?.id ?? null;
        setActiveTeamIdState(fallbackId);
        if (fallbackId) {
          localStorage.setItem("activeTeamId", fallbackId);
        } else {
          localStorage.removeItem("activeTeamId");
        }
      }
    } catch (error) {
      console.error("Failed to refresh teams:", error);
    }
  }

  function setActiveTeamId(id: string | null) {
    setActiveTeamIdState(id);
    // null = "all teams", chosen on purpose - store the sentinel so a refresh
    // does not fall back to the default team (a missing key still does).
    localStorage.setItem("activeTeamId", id ?? ALL_TEAMS_SENTINEL);
  }

  // Refresh teams when workspace changes
  useEffect(() => {
    if (currentWorkspace && accessToken) {
      refreshTeams();
    }
  }, [currentWorkspace?.id, accessToken]);

  return (
    <AuthContext.Provider
      value={{
        user,
        workspaces,
        currentWorkspace,
        activeTeamId,
        workspaceTeams,
        myTeams,
        accessToken,
        isLoading,
        isAuthenticated: !!user,
        login,
        signup,
        logout,
        setCurrentWorkspace,
        setActiveTeamId,
        refreshWorkspaces,
        refreshTeams,
        refreshUser,
        replaceTokens,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

export function isDefaultTeam(teamId: string | null, teams: TeamInfo[]): boolean {
  if (!teamId) return false;
  const team = teams.find((t) => t.id === teamId);
  return team?.isDefault === true;
}
