import { useEffect, useState } from "react";
import posthog from "posthog-js";
import { useLocation } from "wouter";
import { Loader2 } from "lucide-react";
import { signInDestination } from "@/lib/sign-in-destination";

export default function GoogleCallback() {
  const [, setLocation] = useLocation();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // The server puts the tokens after the # (never sent to a server). Drop
    // them from the address and the history entry at once.
    const params = new URLSearchParams(window.location.hash.slice(1));
    window.history.replaceState(null, "", window.location.pathname);
    const token = params.get("token");
    const refresh = params.get("refresh");
    const isNew = params.get("isNew") === "true";
    const errorParam = params.get("error");

    if (errorParam) {
      setError("Google sign-in failed. Please try again.");
      setTimeout(() => setLocation("/login"), 2000);
      return;
    }

    if (!token || !refresh) {
      setError("Google sign-in didn’t finish. Please try again.");
      setTimeout(() => setLocation("/login"), 2000);
      return;
    }

    // Store tokens
    localStorage.setItem("accessToken", token);
    localStorage.setItem("refreshToken", refresh);

    if (isNew) {
      posthog.capture("signup_google", { method: "google" });
    } else {
      posthog.capture("login_google", { method: "google" });
    }

    // A new account owns the workspace it just made. Anyone else lands where
    // the workspace they sign in to says (only its owner goes to onboarding).
    (async () => {
      try {
        const meRes = await fetch("/api/auth/me", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const meData = (await meRes.json()).data;
        const destination = isNew
          ? "/onboarding"
          : signInDestination(meData?.workspaces ?? [], localStorage.getItem("currentWorkspaceId"));

        setTimeout(() => {
          setLocation(destination);
          window.location.reload();
        }, 100);
      } catch {
        setTimeout(() => {
          setLocation(isNew ? "/onboarding" : "/dashboard");
          window.location.reload();
        }, 100);
      }
    })();
  }, [setLocation]);

  if (error) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <p className="text-(--drift) mb-2">{error}</p>
          <p className="text-muted-foreground text-sm">Returning to the login page…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="text-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary mx-auto mb-4" />
        <p className="text-foreground font-medium">Signing you in...</p>
        <p className="text-muted-foreground text-sm mt-1">Please wait</p>
      </div>
    </div>
  );
}
