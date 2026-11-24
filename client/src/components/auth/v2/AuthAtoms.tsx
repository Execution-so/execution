import type {
  ReactNode,
  ChangeEventHandler,
  InputHTMLAttributes,
  ButtonHTMLAttributes,
} from "react";
import { BrandMark } from "@/components/public/BrandMark";
import { BRAND } from "@shared/brand";
import { publicSite } from "@/edition";

const cx = (...parts: Array<string | undefined | false>) => parts.filter(Boolean).join(" ");

export const FieldLabel = ({
  htmlFor,
  children,
}: {
  htmlFor?: string;
  children: ReactNode;
}) => (
  <label className="label" htmlFor={htmlFor}>
    {children}
  </label>
);

export type AuthInputProps = InputHTMLAttributes<HTMLInputElement>;

export const AuthInput = ({ className, ...rest }: AuthInputProps) => (
  <input {...rest} className={cx("input", className)} />
);

export type SocialProvider = "google" | "github";

export const SocialButton = ({
  provider,
  children,
  onClick,
  disabled,
}: {
  provider: SocialProvider;
  children: ReactNode;
  onClick?: ButtonHTMLAttributes<HTMLButtonElement>["onClick"];
  disabled?: boolean;
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className="btn btn-line btn-block gap-2"
  >
    <ProviderGlyph provider={provider} />
    <span>{children}</span>
  </button>
);

export const ProviderGlyph = ({ provider }: { provider: SocialProvider }) => {
  if (provider === "google") {
    return (
      <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
        <path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" />
        <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" />
        <path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" />
        <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56v-2.01c-3.2.7-3.87-1.37-3.87-1.37-.52-1.32-1.27-1.67-1.27-1.67-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.02 1.75 2.69 1.24 3.34.95.1-.74.4-1.24.73-1.53-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.18-3.1-.12-.29-.51-1.46.11-3.04 0 0 .96-.31 3.16 1.18a10.97 10.97 0 0 1 5.74 0c2.2-1.49 3.16-1.18 3.16-1.18.62 1.58.23 2.75.11 3.04.74.81 1.18 1.84 1.18 3.1 0 4.42-2.69 5.4-5.25 5.68.41.36.78 1.05.78 2.12v3.14c0 .31.21.67.8.56C20.21 21.39 23.5 17.07 23.5 12 23.5 5.65 18.35.5 12 .5z" />
    </svg>
  );
};

export const Checkbox = ({
  id,
  checked,
  onChange,
  children,
  after,
}: {
  id: string;
  checked: boolean;
  onChange: ChangeEventHandler<HTMLInputElement>;
  children: ReactNode;
  /** Rendered as a sibling of the label, not inside it, so a link here
   * doesn't share the label's click-to-toggle target (a mis-aimed click on
   * the link would otherwise navigate away and lose the form). */
  after?: ReactNode;
}) => (
  <div className="flex items-start gap-2">
    <input
      id={id}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      className="mt-1 size-4 shrink-0 accent-(--ed-accent)"
    />
    <span className="caption">
      <label htmlFor={id}>{children}</label>
      {after}
    </span>
  </div>
);

export const OrDivider = ({ label = "or" }: { label?: string }) => (
  <div className="flex items-center gap-3 my-4">
    <span className="rule flex-1" />
    <span className="caption">{label}</span>
    <span className="rule flex-1" />
  </div>
);

export type AuthMode = "signin" | "signup";

export const FooterBar = ({ className }: { className?: string }) => (
  <div className={cx("mt-10 pt-5 border-t border-(--rule)", className)}>
    <p className="caption max-w-none">
      {`Read-only to start. ${BRAND.name} never writes to your tools without a prompt.`}
    </p>
  </div>
);

/**
 * The left column of the auth split layout: the mark, the day stamp, the
 * headline and the three-line signal card from the design. Hidden under
 * 900px, where AuthFrame shows the mark above the form instead.
 */
export const LoginSide = ({ mode }: { mode: AuthMode }) => {
  // The free edition (a self-hosted server) has no marketing site, no Slack
  // bot and no Drift Radar, so it promises neither.
  const cloud = publicSite !== null;
  const now = new Date();
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(now);
  const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(now);

  return (
    <>
      <BrandMark withWordmark />
      <div>
        <div className="eyebrow">{`${weekday}, ${time}`}</div>
        {mode === "signin" ? (
          <p className="display text-(length:--step-5) mt-6 max-w-[17ch]">
            Drift has a date. You should hear it <em>early</em>.
          </p>
        ) : (
          <p className="display text-(length:--step-5) mt-6 max-w-[17ch]">
            {cloud
              ? "Connect read-only. Read your first drift report."
              : "Connect read-only. See the work behind each Key Result."}
          </p>
        )}
        <p className="caption mt-6">
          Pace watches the work your team already does, and tells you the week a bet starts
          slipping - not the quarter after.
        </p>

        <div className="card mt-10">
          {[
            {
              tone: "bg-(--ink-1)",
              head: "GITHUB · DETECTED",
              body: (
                <>
                  14 commits merged to <span className="mono">billing-smb</span> this sprint.
                </>
              ),
            },
            {
              tone: "bg-(--ed-accent)",
              head: "PACE · LINKED",
              body: <>Q3 bet is Enterprise readiness. No linked KR.</>,
            },
            cloud
              ? {
                  tone: "bg-(--ink-2)",
                  head: "SLACK · #LEADERSHIP",
                  body: <>Raised for a decision, with the 14 commits attached.</>,
                }
              : {
                  tone: "bg-(--ink-2)",
                  head: "PACE · MOMENTUM",
                  body: <>On Momentum Monday morning, with the 14 commits attached.</>,
                },
          ].map((line) => (
            <div key={line.head} className="row items-start first:border-t-0">
              <span className={cx("glyph mt-1", line.tone)} aria-hidden="true" />
              <div>
                <div className="eyebrow">{line.head}</div>
                <div className="caption mt-1 text-(--ink-2)">{line.body}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
      <p className="caption flex items-center gap-2">
        <span className="dot bg-(--steady)" aria-hidden="true" />
        Read-only by default
      </p>
    </>
  );
};

export function AuthFrame({ side, children }: { side?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid h-full min-[900px]:grid-cols-[1fr_1fr]">
      <aside className="hidden min-[900px]:flex flex-col justify-between gap-10 bg-(--paper-2) border-r border-(--rule) p-10 lg:p-16">
        {side}
      </aside>
      <section className="flex flex-col justify-center p-6 sm:p-10 lg:p-16">
        <div className="w-full max-w-[420px] mx-auto">
          <div className="min-[900px]:hidden mb-8">
            <BrandMark withWordmark />
          </div>
          {children}
        </div>
      </section>
    </div>
  );
}
