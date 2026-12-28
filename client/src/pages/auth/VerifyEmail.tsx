import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { PublicShell } from "@/components/public/PublicShell";
import { AuthFrame, LoginSide } from "@/components/auth/v2/AuthAtoms";
import { usePageMeta } from "@/hooks/use-page-meta";
import { BRAND } from "@shared/brand";

export default function VerifyEmail() {
  usePageMeta({
    title: `Verify email | ${BRAND.name}`,
    description: "Confirming your email address.",
    canonical: `${BRAND.url}/verify-email`,
    noindex: true,
  });
  const [, setLocation] = useLocation();
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("token");

    if (!token) {
      setErrorMsg("This link is incomplete. Open the full link in your verification email.");
      setStatus("error");
      return;
    }

    async function verify() {
      try {
        const res = await fetch("/api/auth/verify-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });
        const data = await res.json();
        if (!res.ok) {
          setErrorMsg(data.error || "Verification failed");
          setStatus("error");
          return;
        }
        setStatus("success");
      } catch {
        setErrorMsg("Network error. Please try again.");
        setStatus("error");
      }
    }

    verify();
  }, []);

  return (
    <PublicShell>
      <AuthFrame side={<LoginSide mode="signin" />}>
        <span className="eyebrow">Email</span>

        {status === "loading" && (
          <div aria-busy="true">
            <h1 className="display text-(length:--step-4) mt-4">Verifying your email</h1>
            <p className="caption mt-3">One moment.</p>
          </div>
        )}

        {status === "success" && (
          <>
            <h1 className="display text-(length:--step-4) mt-4">Email verified</h1>
            <p className="caption mt-3">
              Your email address is confirmed. You can return to your workspace.
            </p>
            <button
              type="button"
              onClick={() => setLocation("/dashboard")}
              className="btn btn-ink btn-block mt-8"
            >
              Go to your dashboard
            </button>
          </>
        )}

        {status === "error" && (
          <>
            <h1 className="display text-(length:--step-4) mt-4">Verification failed</h1>
            <div role="alert" className="alert-drift mt-5">
              {errorMsg}
            </div>
            <button
              type="button"
              onClick={() => setLocation("/login")}
              className="btn btn-line btn-block mt-8"
            >
              Log in
            </button>
          </>
        )}
      </AuthFrame>
    </PublicShell>
  );
}
