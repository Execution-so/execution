import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Eye, EyeOff } from "lucide-react";
import { PublicShell } from "@/components/public/PublicShell";
import { AuthFrame, AuthInput, FieldLabel, LoginSide } from "@/components/auth/v2/AuthAtoms";
import { usePageMeta } from "@/hooks/use-page-meta";
import { BRAND } from "@shared/brand";

export default function ResetPassword() {
  usePageMeta({
    title: `Reset password | ${BRAND.name}`,
    description: "Choose a new password.",
    canonical: `${BRAND.url}/reset-password`,
    noindex: true,
  });
  const [, setLocation] = useLocation();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  const token = new URLSearchParams(window.location.search).get("token");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    setIsLoading(true);

    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword: password }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Failed to reset password");
        return;
      }

      setSuccess(true);
      setTimeout(() => setLocation("/login"), 3000);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  if (!token) {
    return (
      <PublicShell navLinks={[]}>
        <AuthFrame side={<LoginSide mode="signin" />}>
          <span className="eyebrow">Reset</span>
          <h1 className="display text-(length:--step-4) mt-4">Invalid link</h1>
          <p className="caption mt-3">
            No reset token found. Please request a new password reset.
          </p>
          <Link asChild href="/forgot-password">
            <a href="/forgot-password" className="btn btn-ink btn-block mt-8">
              Request a new link
            </a>
          </Link>
        </AuthFrame>
      </PublicShell>
    );
  }

  return (
    <PublicShell navLinks={[]}>
      <AuthFrame side={<LoginSide mode="signin" />}>
        {success ? (
          <>
            <span className="eyebrow">Done</span>
            <h1 className="display text-(length:--step-4) mt-4">Password reset</h1>
            <p className="caption mt-3">
              Your password has been updated. Taking you to the log in page.
            </p>
          </>
        ) : (
          <>
            <span className="eyebrow">Reset</span>
            <h1 className="display text-(length:--step-4) mt-4">Reset your password</h1>
            <p className="caption mt-3">Enter your new password below.</p>

            <form onSubmit={handleSubmit} className="flex flex-col gap-4 mt-8">
              <div className="field">
                <FieldLabel htmlFor="reset-password">New password</FieldLabel>
                <div className="relative">
                  <AuthInput
                    id="reset-password"
                    className="pr-10"
                    type={showPassword ? "text" : "password"}
                    placeholder="Min. 8 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    required
                    disabled={isLoading}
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

              <div className="field">
                <FieldLabel htmlFor="reset-confirm">Confirm password</FieldLabel>
                <div className="relative">
                  <AuthInput
                    id="reset-confirm"
                    className="pr-10"
                    type={showConfirmPassword ? "text" : "password"}
                    placeholder="Re-enter password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    required
                    disabled={isLoading}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-(--ink-3) hover:text-(--ink-1)"
                    tabIndex={-1}
                    aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                  >
                    {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {error && (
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
                {isLoading ? "Resetting..." : "Reset password"}
              </button>
            </form>
          </>
        )}
      </AuthFrame>
    </PublicShell>
  );
}
