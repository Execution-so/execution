import { useState, useEffect } from "react";
import { Link, useParams, useLocation } from "wouter";
import { Eye, EyeOff } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { PublicShell } from "@/components/public/PublicShell";
import { AuthFrame, AuthInput, FieldLabel, LoginSide } from "@/components/auth/v2/AuthAtoms";
import { friendlyError } from "@/components/auth/v2/AuthPanel";
import { usePageMeta } from "@/hooks/use-page-meta";
import { BRAND } from "@shared/brand";

interface InvitationInfo {
  email: string;
  role: string;
  workspaceName: string;
  /** Titles of the Key Results a goal owner invite names this person the owner of. */
  goals?: string[];
  /** The address already has an account: it signs in, it is never signed in by the link. */
  hasAccount?: boolean;
}

export default function AcceptInvitation() {
  usePageMeta({
    title: `Accept invitation | ${BRAND.name}`,
    description: "Join the workspace you were invited to.",
    canonical: `${BRAND.url}/invitations`,
    noindex: true,
  });
  const { token } = useParams<{ token: string }>();
  const [, setLocation] = useLocation();
  const { user, accessToken, login } = useAuth();

  const [status, setStatus] = useState<"loading" | "invite-info" | "accepting" | "success" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState("");
  const [inviteInfo, setInviteInfo] = useState<InvitationInfo | null>(null);

  // Form state
  const [fullName, setFullName] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  // Fetch invitation details
  useEffect(() => {
    async function fetchInvite() {
      try {
        const res = await fetch(`/api/workspaces/invitations/${token}`);
        const body = await res.json();
        if (!res.ok) {
          setErrorMsg(body.error || "Invalid invitation");
          setStatus("error");
          return;
        }
        setInviteInfo(body.data);

        // If user is already logged in, accept via the old endpoint
        if (user && accessToken) {
          await acceptForLoggedInUser(accessToken);
        } else {
          setStatus("invite-info");
        }
      } catch {
        setErrorMsg("Network error. Please try again.");
        setStatus("error");
      }
    }

    fetchInvite();
  }, [token]);

  // If user logs in after page loads, accept
  useEffect(() => {
    if (user && accessToken && status === "invite-info") {
      acceptForLoggedInUser(accessToken);
    }
  }, [user, accessToken]);

  // For already logged-in users - use the existing accept endpoint
  async function acceptForLoggedInUser(authToken: string) {
    setStatus("accepting");
    try {
      const res = await fetch(`/api/workspaces/invitations/${token}/accept`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
      });
      const body = await res.json();
      if (!res.ok) {
        setErrorMsg(body.error || "Failed to accept invitation");
        setStatus("error");
        return;
      }
      const data = body.data;
      // Switch to the invited workspace
      if (data.workspaceId) {
        localStorage.setItem("currentWorkspaceId", data.workspaceId);
      }
      setStatus("success");
      setTimeout(() => {
        window.location.href = "/dashboard";
      }, 2000);
    } catch {
      setErrorMsg("Network error. Please try again.");
      setStatus("error");
    }
  }

  // The address already has an account: sign in, and the effect above accepts.
  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    setIsSubmitting(true);
    try {
      await login(inviteInfo!.email, password);
    } catch (err) {
      setFormError(friendlyError(err instanceof Error ? err.message : "Could not sign in. Please try again."));
      setIsSubmitting(false);
    }
  };

  // One step for a new person: create the account, accept the invitation, sign in
  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");

    if (fullName.length < 2) {
      setFormError("Name must be at least 2 characters");
      return;
    }
    if (password.length < 8) {
      setFormError("Password must be at least 8 characters");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/workspaces/invitations/${token}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          password,
          jobTitle: jobTitle || undefined,
        }),
      });

      const body = await res.json();
      if (!res.ok) {
        setFormError(body.error || "Failed to join workspace");
        setIsSubmitting(false);
        return;
      }
      const data = body.data;

      // Store tokens - the user is now logged in
      localStorage.setItem("accessToken", data.accessToken);
      localStorage.setItem("refreshToken", data.refreshToken);
      // Set the invited workspace as current (not the user's own workspace)
      if (data.invitedWorkspaceId) {
        localStorage.setItem("currentWorkspaceId", data.invitedWorkspaceId);
      } else if (data.workspaces?.length > 0) {
        localStorage.setItem("currentWorkspaceId", data.workspaces[0].id);
      }

      setStatus("success");
      setTimeout(() => {
        // Full page reload to pick up the new auth state
        window.location.href = "/dashboard";
      }, 1500);
    } catch {
      setFormError("Network error. Please try again.");
      setIsSubmitting(false);
    }
  };

  // Shown above both forms: a new person's and the sign in step's.
  const goals = inviteInfo?.goals ?? [];
  const invitedGoals = goals.length > 0 && (
    <div className="mt-5" data-testid="invited-goals">
      <p className="caption">
        {goals.length === 1
          ? "When you join, you will own this Key Result. Your workspace role stays separate."
          : "When you join, you will own these Key Results. Your workspace role stays separate."}
      </p>
      <ul className="mt-2 list-disc pl-5">
        {goals.map((goal, i) => (
          <li key={i}>{goal}</li>
        ))}
      </ul>
    </div>
  );

  return (
    <PublicShell>
      <AuthFrame side={<LoginSide mode="signup" />}>
        <span className="eyebrow">Invitation</span>

        {status === "loading" && (
          <div aria-busy="true">
            <h1 className="display text-(length:--step-4) mt-4">Loading invitation</h1>
            <p className="caption mt-3">One moment.</p>
          </div>
        )}

        {status === "accepting" && (
          <div aria-busy="true">
            <h1 className="display text-(length:--step-4) mt-4">Joining the workspace</h1>
            <p className="caption mt-3">Please wait while we add you.</p>
          </div>
        )}

        {status === "success" && (
          <>
            <h1 className="display text-(length:--step-4) mt-4">You are in</h1>
            <p className="caption mt-3">Taking you to your dashboard.</p>
          </>
        )}

        {status === "error" && (
          <>
            <h1 className="display text-(length:--step-4) mt-4">We couldn’t open this invitation</h1>
            <div role="alert" className="alert-drift mt-5">
              {errorMsg}
            </div>
            <p className="caption mt-3">Check the link in your email or ask the person who invited you for a new one.</p>
            <button
              type="button"
              onClick={() => setLocation("/")}
              className="btn btn-line btn-block mt-8"
            >
              Go home
            </button>
          </>
        )}

        {status === "invite-info" && inviteInfo?.hasAccount && (
          <>
            <h1 className="display text-(length:--step-4) mt-4">Join {inviteInfo.workspaceName}</h1>
            <p className="caption mt-3">
              You have been invited as {/^[aeiou]/i.test(inviteInfo.role) ? "an" : "a"}{" "}
              <strong>{inviteInfo.role}</strong>. This email already has an account, so sign in to join.
            </p>
            <div className="mt-4">
              <span className="stamp stamp-accent">{inviteInfo.email}</span>
            </div>
            {invitedGoals}

            <form onSubmit={handleSignIn} className="flex flex-col gap-4 mt-8">
              <div className="field">
                <FieldLabel htmlFor="invite-signin-password">Password</FieldLabel>
                <AuthInput
                  id="invite-signin-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                  disabled={isSubmitting}
                />
              </div>

              {formError && (
                <div role="alert" className="alert-drift">
                  {formError}
                </div>
              )}

              <button
                type="submit"
                className="btn btn-ink btn-block mt-1"
                disabled={isSubmitting}
                aria-busy={isSubmitting}
              >
                {isSubmitting ? "Signing in..." : "Sign in and join"}
              </button>
            </form>

            <p className="caption mt-6">
              No password, or signed up another way? Sign in on the sign in page, then open your
              invitation link again.
            </p>
            <Link asChild href="/login">
              <a href="/login" className="btn btn-line btn-block mt-3">
                Go to sign in
              </a>
            </Link>
          </>
        )}

        {status === "invite-info" && inviteInfo && !inviteInfo.hasAccount && (
          <>
            <h1 className="display text-(length:--step-4) mt-4">Join {inviteInfo.workspaceName}</h1>
            <p className="caption mt-3">
              You have been invited as {/^[aeiou]/i.test(inviteInfo.role) ? "an" : "a"}{" "}
              <strong>{inviteInfo.role}</strong>. Set up your account to get started.
            </p>
            <div className="mt-4">
              <span className="stamp stamp-accent">{inviteInfo.email}</span>
            </div>
            {invitedGoals}

            <form onSubmit={handleJoin} className="flex flex-col gap-4 mt-8">
              <div className="field">
                <FieldLabel htmlFor="invite-name">Full name</FieldLabel>
                <AuthInput
                  id="invite-name"
                  type="text"
                  placeholder="Jane Smith"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  autoComplete="name"
                  required
                  disabled={isSubmitting}
                />
              </div>

              <div className="field">
                <FieldLabel htmlFor="invite-title">Job title (optional)</FieldLabel>
                <AuthInput
                  id="invite-title"
                  type="text"
                  placeholder="Product Manager, Engineering Lead..."
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  autoComplete="organization-title"
                  disabled={isSubmitting}
                />
              </div>

              <div className="field">
                <FieldLabel htmlFor="invite-password">Create password</FieldLabel>
                <div className="relative">
                  <AuthInput
                    id="invite-password"
                    className="pr-10"
                    type={showPassword ? "text" : "password"}
                    placeholder="Min. 8 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    required
                    disabled={isSubmitting}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-(--ink-3) hover:text-(--ink-1)"
                    tabIndex={-1}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {formError && (
                <div role="alert" className="alert-drift">
                  {formError}
                </div>
              )}

              <button
                type="submit"
                className="btn btn-ink btn-block mt-1"
                disabled={isSubmitting}
                aria-busy={isSubmitting}
              >
                {isSubmitting ? "Joining..." : "Create account and join"}
              </button>
            </form>
          </>
        )}
      </AuthFrame>
    </PublicShell>
  );
}
