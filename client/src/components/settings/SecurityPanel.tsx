import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Eye, EyeOff, Loader2, Lock, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SettingsCard } from "./SettingsCard";
import { tokens } from "@/lib/design-tokens";
import { useDensity } from "@/hooks/use-density";
import { settingsCopy } from "@/lib/copy/settings";
import { useAuth } from "@/context/AuthContext";

/**
 * SecurityPanel - v2 deep-form for the Security settings tab.
 *
 * Lifted from the inline `renderSecurity` in `pages/dashboard/Settings.tsx`
 * (~119 LoC). Restyled to v2 tokens, paired `<Label htmlFor>` inputs, unique
 * eye-toggle aria-labels, inline validation messages using status tokens,
 * 5-second auto-dismiss on success, gradient submit button.
 *
 * The 2FA section is rendered as a quieter SettingsCard with no body - its
 * description text IS the message, and a "On the roadmap" pill in the action
 * slot signals "intentional roadmap item" instead of "missing feature".
 */
export function SecurityPanel() {
  const density = useDensity();
  const { accessToken, replaceTokens } = useAuth();
  const copy = settingsCopy.cards.security;

  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  // Auto-dismiss the success message 5 seconds after it appears. Cleanup-safe
  // (clears the timer on unmount or when success flips back).
  useEffect(() => {
    if (!success) return;
    const t = setTimeout(() => setSuccess(false), 5000);
    return () => clearTimeout(t);
  }, [success]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess(false);

    // Validation order matches the prior inline behavior: length check first,
    // then match check.
    if (newPw.length < 8) {
      setError("New password must be at least 8 characters");
      return;
    }
    if (newPw !== confirmPw) {
      setError("New passwords do not match");
      return;
    }

    if (!accessToken) {
      setError("Your session has expired. Please refresh the page.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          currentPassword: currentPw,
          newPassword: newPw,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Failed to change password");
        return;
      }
      // The change ended every sign in, this one too: carry on with the new pair.
      if (data.data?.accessToken) replaceTokens(data.data);
      setSuccess(true);
      setCurrentPw("");
      setNewPw("");
      setConfirmPw("");
    } catch {
      setError("Failed to change password");
    } finally {
      setLoading(false);
    }
  };

  const submitDisabled =
    loading || !currentPw || !newPw || !confirmPw;

  return (
    <div style={{ maxWidth: 760 }}>
      <SettingsCard
        icon={<Shield size={14} />}
        title={copy.title}
        description={copy.subtitle}
      >
        <form
          onSubmit={handleSubmit}
          className="space-y-4"
          style={{ paddingTop: density.rowPadY }}
        >
          <div>
            <h3
              style={{
                font: `500 14px/1.3 ${tokens.font.sans}`,
                color: tokens.fg[1],
                margin: 0,
                marginBottom: 4,
                letterSpacing: "-0.005em",
              }}
            >
              {copy.changePassword.title}
            </h3>
            <p
              style={{
                font: `400 12.5px/1.5 ${tokens.font.sans}`,
                color: tokens.fg[4],
                margin: 0,
              }}
            >
              {copy.changePassword.description}
            </p>
          </div>

          <PasswordField
            id="sec-current"
            label={copy.changePassword.currentLabel}
            value={currentPw}
            onChange={(v) => {
              setCurrentPw(v);
              setError("");
              setSuccess(false);
            }}
            show={showCurrent}
            onToggle={() => setShowCurrent((s) => !s)}
            disabled={loading}
          />

          <div className="space-y-1.5">
            <PasswordField
              id="sec-new"
              label={copy.changePassword.newLabel}
              value={newPw}
              onChange={(v) => {
                setNewPw(v);
                setError("");
                setSuccess(false);
              }}
              show={showNew}
              onToggle={() => setShowNew((s) => !s)}
              disabled={loading}
            />
            <p
              style={{
                font: `400 11.5px/1.4 ${tokens.font.sans}`,
                color: tokens.fg[4],
                margin: 0,
              }}
            >
              {copy.changePassword.requirement}
            </p>
          </div>

          <PasswordField
            id="sec-confirm"
            label={copy.changePassword.confirmLabel}
            value={confirmPw}
            onChange={(v) => {
              setConfirmPw(v);
              setError("");
              setSuccess(false);
            }}
            show={showConfirm}
            onToggle={() => setShowConfirm((s) => !s)}
            disabled={loading}
          />

          {error && (
            <p
              role="alert"
              style={{
                font: `400 12px/1.4 ${tokens.font.sans}`,
                color: tokens.status.errorLight,
                margin: 0,
              }}
            >
              {error}
            </p>
          )}
          {success && (
            <p
              role="status"
              style={{
                font: `400 12px/1.4 ${tokens.font.sans}`,
                color: tokens.status.successLight,
                margin: 0,
              }}
            >
              {copy.changePassword.success}
            </p>
          )}

          <Button
            type="submit"
            disabled={submitDisabled}
            className="w-full sm:w-auto gap-2"
            style={{
              background: tokens.gradient.primary,
              color: tokens.bg.canvas,
              boxShadow: tokens.gradient.primaryShadow,
            }}
          >
            {loading ? (
              <>
                <Loader2 size={14} className="animate-spin" aria-hidden />
                Changing…
              </>
            ) : (
              copy.changePassword.submit
            )}
          </Button>
        </form>
      </SettingsCard>

      <SettingsCard
        icon={<Lock size={14} />}
        title={copy.twoFactor.title}
        description={copy.twoFactor.comingSoon}
        action={
          <span
            style={{
              font: `500 10px/1 ${tokens.font.mono}`,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              padding: "4px 8px",
              borderRadius: 999,
              background: tokens.bg.subtle,
              color: tokens.fg[4],
              border: `1px solid ${tokens.border.default}`,
              flexShrink: 0,
            }}
          >
            On the roadmap
          </span>
        }
      >
        {/* No body - the description IS the message; the pill is the visual
            signal. Empty fragment keeps the SettingsCard children prop happy. */}
        <></>
      </SettingsCard>
    </div>
  );
}

interface PasswordFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  show: boolean;
  onToggle: () => void;
  disabled?: boolean;
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  show,
  onToggle,
  disabled,
}: PasswordFieldProps) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} style={{ color: tokens.fg[3] }}>
        {label}
      </Label>
      <div className="relative">
        <Input
          id={id}
          type={show ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          required
          style={{
            background: tokens.bg.subtle,
            borderColor: tokens.border.default,
            color: tokens.fg[1],
            paddingRight: 40,
          }}
        />
        <button
          type="button"
          aria-label={show ? "Hide password" : "Show password"}
          onClick={onToggle}
          tabIndex={-1}
          className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center rounded-md transition-colors"
          style={{
            color: tokens.fg[4],
            minWidth: 40,
            minHeight: 40,
          }}
        >
          {show ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
        </button>
      </div>
    </div>
  );
}
