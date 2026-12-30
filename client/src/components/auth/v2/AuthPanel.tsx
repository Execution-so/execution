import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { Eye, EyeOff } from "lucide-react";
import posthog from "posthog-js";
import { useAuth } from "@/context/AuthContext";
import { signInDestination } from "@/lib/sign-in-destination";
import { PublicShell } from "@/components/public/PublicShell";
import { BrandMark } from "@/components/public/BrandMark";
import {
  AuthFrame,
  AuthInput,
  Checkbox,
  FieldLabel,
  FooterBar,
  LoginSide,
  OrDivider,
  SocialButton,
  type AuthMode,
} from "./AuthAtoms";
import { BRAND } from "@shared/brand";
import { publicSite } from "@/edition-shell";

export type AuthPanelProps = {
  mode: AuthMode;
};

/** The server's 401 body and the rate limiter's 429 body, in the design's voice. */
export const friendlyError = (raw: string) => {
  // apiRequest throws "401: Invalid email or password"; the status prefix is
  // transport detail, never copy.
  const message = raw.replace(/^\d{3}:\s*/, "");
  if (message.includes("Too many")) return "Too many tries. Try again later.";
  if (message === "Invalid email or password") return "Email or password is wrong.";
  return message;
};

export const AuthPanel = ({ mode }: AuthPanelProps) => {
  const [, setLocation] = useLocation();
  const { login, signup } = useAuth();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [invitationCode, setInvitationCode] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [agree, setAgree] = useState(false);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [handingOff, setHandingOff] = useState(false);

  // Self-hosted installs have no invitation gate. Ask until the server says no.
  // Read on the sign in page too: its "New here?" line follows signupClosed.
  const { data: signupOptions } = useQuery({
    queryKey: ["/api/auth/signup-options"],
    queryFn: async () => (await fetch("/api/auth/signup-options")).json(),
    staleTime: Infinity,
  });
  const invitationRequired = signupOptions?.data?.invitationRequired !== false;
  // A self-hosted install closes sign up after its first account. Open until
  // the server says no, so Cloud and a failed request render the form.
  const signupClosed = signupOptions?.data?.signupOpen === false;
  // A self-hosted server with no account yet has nobody to sign in: its first
  // visitor lands on sign in (every signed out page sends there) and goes on to sign up.
  const noAccountYet = signupOptions?.data?.noAccountYet === true;
  useEffect(() => {
    if (mode === "signin" && noAccountYet) setLocation("/signup", { replace: true });
  }, [mode, noAccountYet, setLocation]);

  // A self-hosted install has no Google or GitHub sign in until its admin sets
  // one up. Each shows until the server says no, so Cloud renders as before
  // and a failed request hides nothing.
  const { data: providers } = useQuery({
    queryKey: ["/api/auth/providers"],
    queryFn: async () => (await fetch("/api/auth/providers")).json(),
    staleTime: Infinity,
  });
  const withGoogle = providers?.data?.google !== false;
  const withGithub = providers?.data?.github !== false;

  // Surface OAuth-flow invitation errors that the server bounces back as
  // ?error= query params on /signup. Strip them from the URL after reading so
  // they don't stick around through subsequent navigation.
  useEffect(() => {
    if (mode !== "signup" || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const errKey = params.get("error");
    if (errKey === "invalid_invitation_code") {
      setError("That invitation code isn't valid. Double-check the code we shared with you.");
    } else if (errKey === "invitation_required") {
      setError("Enter your invitation code before continuing with Google or GitHub.");
    } else if (errKey !== "signup_closed") {
      // signup_closed needs no line of its own: the page below already says so.
      return;
    }
    params.delete("error");
    const next = params.toString();
    window.history.replaceState(
      null,
      "",
      window.location.pathname + (next ? `?${next}` : ""),
    );
  }, [mode]);

  // Cover the post-submit chunk load with a holding surface so the first app
  // frame is intentional rather than a flash of an unstyled route.
  const handOffToApp = () => setHandingOff(true);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (mode === "signup" && publicSite && !agree) {
      setError("Please accept the Terms and Privacy Policy to continue.");
      return;
    }
    setIsLoading(true);
    try {
      if (mode === "signin") {
        await login(email, password);
        posthog.capture("login_completed", { method: "email" });
        const meRes = await fetch("/api/auth/me", {
          headers: { Authorization: `Bearer ${localStorage.getItem("accessToken")}` },
        });
        const meData = (await meRes.json()).data;
        handOffToApp();
        // login() saved the workspace it lands in.
        setLocation(signInDestination(meData?.workspaces ?? [], localStorage.getItem("currentWorkspaceId")));
      } else {
        await signup({
          email,
          password,
          fullName: fullName.trim(),
          invitationCode: invitationCode.trim(),
        });
        posthog.capture("signup_completed", { method: "email" });
        handOffToApp();
        setLocation("/onboarding");
      }
    } catch (err) {
      setHandingOff(false);
      const message = err instanceof Error ? err.message : null;
      setError(
        friendlyError(
          message ||
            (mode === "signin"
              ? "Invalid email or password"
              : "Failed to create account"),
        ),
      );
    } finally {
      setIsLoading(false);
    }
  };

  const subhead =
    mode === "signin"
      ? "Use the account connected to your workspace."
      // No "drift in week one" claim (T13 copy audit): new initiatives sit in a
      // 7-day grace window before any drift finding is built.
      // Cloud (publicSite set) has no free plan, a new workspace starts the trial (decision 0016).
      : publicSite
        ? invitationRequired
          ? "Enter your invitation code below. Signing up creates your workspace and starts your 14-day Team trial. Next, draft a plan with Pace or enter your own goals. No credit card required."
          : "Signing up creates your workspace and starts your 14-day Team trial. Next, draft a plan with Pace or enter your own goals. No credit card required."
        : "Create an account on this self-hosted server. You can set goals and manage tasks without an AI key.";

  const submitLabel =
    mode === "signin" ? `Sign in to ${BRAND.name}` : "Create account";

  // Self-hosted, after the first account: no form to fill in, only the way on.
  // (Every hook of this component is above this line.)
  if (mode === "signup" && signupClosed) {
    return (
      <PublicShell>
        <AuthFrame side={<LoginSide mode={mode} />}>
          <span className="eyebrow">Invite only</span>
          <h1 className="display text-(length:--step-4) mt-4">Sign up is closed</h1>
          <p className="text-(--ink-2) mt-3">
            This server already has its first account. To join, ask someone on the team for an
            invite link. If you have an account, sign in.
          </p>
          <Link asChild href="/login">
            <a href="/login" className="btn btn-ink btn-block mt-8">
              Sign in
            </a>
          </Link>
          <FooterBar />
        </AuthFrame>
      </PublicShell>
    );
  }

  return (
    <PublicShell>
      <AuthFrame side={<LoginSide mode={mode} />}>
        <span className="eyebrow">{mode === "signin" ? "Welcome back" : "Get started"}</span>
        <h1 className="display text-(length:--step-4) mt-4">
          {mode === "signin" ? `Sign in to ${BRAND.name}` : "Create your account"}
        </h1>
        <p className="caption mt-3">{subhead}</p>

        {/* With no provider the block is empty and keeps its top margin as the gap above the form. */}
        <div className="flex flex-col gap-2 mt-8">
          {withGoogle && (
          <SocialButton
            provider="google"
            onClick={() => {
              if (mode === "signup") {
                const code = invitationCode.trim();
                if (!invitationRequired) {
                  window.location.href = "/api/auth/google";
                  return;
                }
                if (!code) {
                  document.getElementById("auth-invitation")?.focus();
                  setError("Enter your invitation code before continuing with Google.");
                  return;
                }
                window.location.href = `/api/auth/google?invitation_code=${encodeURIComponent(code)}`;
              } else {
                window.location.href = "/api/auth/google";
              }
            }}
            disabled={isLoading}
          >
            Continue with Google
          </SocialButton>
          )}
          {withGithub && (
          <SocialButton
            provider="github"
            onClick={() => {
              if (mode === "signup") {
                const code = invitationCode.trim();
                if (!invitationRequired) {
                  window.location.href = "/api/auth/github";
                  return;
                }
                if (!code) {
                  document.getElementById("auth-invitation")?.focus();
                  setError("Enter your invitation code before continuing with GitHub.");
                  return;
                }
                window.location.href = `/api/auth/github?invitation_code=${encodeURIComponent(code)}`;
              } else {
                window.location.href = "/api/auth/github";
              }
            }}
            disabled={isLoading}
          >
            Continue with GitHub
          </SocialButton>
          )}
        </div>

        {(withGoogle || withGithub) && <OrDivider />}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {mode === "signup" && (
            <>
              {invitationRequired && (
              <div className="field">
                <FieldLabel htmlFor="auth-invitation">Invitation code</FieldLabel>
                <AuthInput
                  id="auth-invitation"
                  type="text"
                  placeholder="Use the code we gave you"
                  value={invitationCode}
                  onChange={(e) => { setInvitationCode(e.target.value); setError(""); }}
                  autoFocus
                  autoComplete="off"
                  autoCapitalize="characters"
                  aria-invalid={Boolean(error?.includes("invitation code"))}
                  aria-describedby="invitation-error"
                  spellCheck={false}
                  required
                  disabled={isLoading}
                />
                {error?.includes("invitation code") && <p id="invitation-error" role="alert" className="alert-drift mt-1">{error}</p>}
                {publicSite && (
                  <p className="caption mt-1">
                    No code yet?{" "}
                    {/* Always the waitlist: the code field shows only while Cloud sign up asks for a code. */}
                    <Link asChild href="/waitlist">
                      <a href="/waitlist" className="navlink utility-link">Request access</a>
                    </Link>
                  </p>
                )}
              </div>
              )}
              <div className="field">
                <FieldLabel htmlFor="auth-name">Full name</FieldLabel>
                <AuthInput
                  id="auth-name"
                  type="text"
                  placeholder="Jordan Smith"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  autoComplete="name"
                  required
                  disabled={isLoading}
                />
              </div>
            </>
          )}

          <div className="field">
            <FieldLabel htmlFor="auth-email">Work email</FieldLabel>
            <AuthInput
              id="auth-email"
              type="email"
              placeholder="you@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoFocus={mode === "signin"}
              autoComplete="email"
              required
              disabled={isLoading}
            />
          </div>

          <div className="field">
            <div className="flex items-baseline justify-between gap-3">
              <FieldLabel htmlFor="auth-password">Password</FieldLabel>
              {mode === "signin" && (
                <Link asChild href="/forgot-password">
                  <a href="/forgot-password" className="navlink utility-link">
                    Forgot password?
                  </a>
                </Link>
              )}
            </div>
            <div className="relative">
              <AuthInput
                id="auth-password"
                className="pr-10"
                type={showPwd ? "text" : "password"}
                placeholder={
                  mode === "signin" ? "Enter your password" : "Create a password"
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                required
                minLength={mode === "signup" ? 8 : undefined}
                disabled={isLoading}
              />
              <button
                type="button"
                onClick={() => setShowPwd((s) => !s)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-(--ink-3) hover:text-(--ink-1)"
                tabIndex={-1}
                aria-label={showPwd ? "Hide password" : "Show password"}
              >
                {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {mode === "signup" && <p className="caption">Use at least 8 characters for your password.</p>}
          {mode === "signin" ? (
            <Checkbox id="auth-remember" checked={remember} onChange={() => setRemember((r) => !r)}>
              Keep me signed in for 30 days
            </Checkbox>
          ) : publicSite ? (
            <Checkbox
              id="auth-terms"
              checked={agree}
              onChange={() => setAgree((a) => !a)}
              after={
                <>
                  {" "}
                  <Link asChild href={publicSite.termsHref}>
                    <a href={publicSite.termsHref}>Terms</a>
                  </Link>{" "}
                  &amp;{" "}
                  <Link asChild href={publicSite.privacyHref}>
                    <a href={publicSite.privacyHref}>Privacy Policy</a>
                  </Link>
                </>
              }
            >
              I agree to the
            </Checkbox>
          ) : null}

          {error && !(mode === "signup" && invitationRequired && error.includes("invitation code")) && (
            <div role="alert" className="alert-drift">
              {error}
            </div>
          )}

          <button
            type="submit"
            className="btn btn-ink btn-block mt-1"
            disabled={isLoading}
            aria-busy={isLoading}
          >
            {isLoading ? "Working..." : submitLabel}
          </button>
        </form>

        <p className="caption mt-6 text-center">
          {mode === "signin" ? (
            <>
              {publicSite && invitationRequired && !signupClosed && <><Link href="/signup">I have an invitation code</Link><br /></>}
              New here?{" "}
              {publicSite ? (
                <Link asChild href={publicSite.requestAccessHref}>
                  <a href={publicSite.requestAccessHref}>{publicSite.requestAccessLabel}</a>
                </Link>
              ) : signupClosed ? (
                "Ask someone on the team for an invite link."
              ) : (
                <Link asChild href="/signup">
                  <a href="/signup">Create an account</a>
                </Link>
              )}
            </>
          ) : (
            <>
              Have an account?{" "}
              <Link asChild href="/login">
                <a href="/login">Sign in</a>
              </Link>
            </>
          )}
        </p>

        <FooterBar />
      </AuthFrame>

      {handingOff && (
        <div
          className="fixed inset-0 z-50 bg-background flex items-center justify-center"
          aria-busy="true"
        >
          <BrandMark size={40} />
        </div>
      )}
    </PublicShell>
  );
};

export default AuthPanel;
