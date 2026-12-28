import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { PublicShell } from "@/components/public/PublicShell";
import { AuthFrame, AuthInput, FieldLabel, LoginSide } from "@/components/auth/v2/AuthAtoms";
import { usePageMeta } from "@/hooks/use-page-meta";
import { BRAND } from "@shared/brand";

export default function ForgotPassword() {
  usePageMeta({
    title: `Forgot password | ${BRAND.name}`,
    description: "Request a password reset link.",
    canonical: `${BRAND.url}/forgot-password`,
  });
  const [email, setEmail] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  // A self-hosted server may have no email, and then the reset link goes to its
  // log instead of an inbox. Assume email works until the server says it does not.
  const { data: options } = useQuery({
    queryKey: ["/api/auth/signup-options"],
    queryFn: async () => (await fetch("/api/auth/signup-options")).json(),
    staleTime: Infinity,
  });
  const noEmail = options?.data?.emailConfigured === false;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError("");

    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (response.status === 429) {
        setError("Too many reset requests. Please wait before trying again.");
        return;
      }
      if (!response.ok) throw new Error("Reset request failed");
      setSent(true);
    } catch {
      setError("We could not request a reset link. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <PublicShell>
      <AuthFrame side={<LoginSide mode="signin" />}>
        {sent && noEmail ? (
          <>
            <span className="eyebrow">Ask your admin</span>
            <h1 className="display text-(length:--step-4) mt-4">Reset link created</h1>
            <p className="caption mt-3">
              This server has no email set up, so nothing was sent. If an account exists for{" "}
              <strong>{email}</strong>, its reset link is in the server log. Ask whoever runs the
              server to pass it on. The link works for one hour.
            </p>
            <Link asChild href="/login">
              <a href="/login" className="btn btn-line btn-block mt-8">
                Back to log in
              </a>
            </Link>
          </>
        ) : sent ? (
          <>
            <span className="eyebrow">Check your inbox</span>
            <h1 className="display text-(length:--step-4) mt-4">Check your email</h1>
            <p className="caption mt-3">
              If an account exists for <strong>{email}</strong>, we have sent a password reset
              link.
            </p>
            <Link asChild href="/login">
              <a href="/login" className="btn btn-line btn-block mt-8">
                Back to log in
              </a>
            </Link>
          </>
        ) : (
          <>
            <span className="eyebrow">Reset</span>
            <h1 className="display text-(length:--step-4) mt-4">Forgot password?</h1>
            <p className="caption mt-3">
              {noEmail
                ? "This server has no email set up. Enter your email and the reset link goes to the server log, where whoever runs the server can read it."
                : "Enter your account email to request a password reset link."}
            </p>

            <form onSubmit={handleSubmit} className="flex flex-col gap-4 mt-8">
              <div className="field">
                <FieldLabel htmlFor="forgot-email">Email</FieldLabel>
                <AuthInput
                  id="forgot-email"
                  type="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  required
                  disabled={isLoading}
                />
              </div>

              {error && <p className="alert-drift" role="alert">{error}</p>}
              <button
                type="submit"
                className="btn btn-ink btn-block mt-1"
                disabled={isLoading}
                aria-busy={isLoading}
              >
                {isLoading ? "Sending..." : noEmail ? "Create reset link" : "Send reset link"}
              </button>
            </form>

            <p className="caption mt-6 text-center">
              <Link asChild href="/login">
                <a href="/login">Back to log in</a>
              </Link>
            </p>
          </>
        )}
      </AuthFrame>
    </PublicShell>
  );
}
