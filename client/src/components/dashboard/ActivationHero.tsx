import { useEffect, useRef } from "react";
import { Link } from "wouter";
import posthog from "posthog-js";
import { Check, ChevronRight, CheckCircle2, Link2, UserPlus, Sparkles } from "lucide-react";
import { useActivation } from "@/hooks/use-activation";
import { tokens } from "@/lib/design-tokens";

type StepKey = "checkin" | "integration" | "invite";

interface StepDef {
  key: StepKey;
  title: string;
  description: string;
  href: string;
  Icon: typeof CheckCircle2;
}

const STEPS: StepDef[] = [
  {
    key: "checkin",
    title: "Log a check-in",
    description: "Record progress on a Key Result so Pace can track velocity.",
    href: "/plans",
    Icon: CheckCircle2,
  },
  {
    key: "integration",
    title: "Connect an integration",
    description: "Link Jira, Linear, Slack, or GitHub to surface execution signal.",
    href: "/settings?tab=integrations",
    Icon: Link2,
  },
  {
    key: "invite",
    title: "Invite your team",
    description: "Add teammates so Pace can route approvals, mentions, and nudges.",
    href: "/settings?tab=team-members",
    Icon: UserPlus,
  },
];

export function ActivationHero() {
  const { data, isLoading } = useActivation();
  const completedFiredRef = useRef(false);

  useEffect(() => {
    if (data?.allDone && !completedFiredRef.current) {
      posthog.capture("activation_hero_completed");
      completedFiredRef.current = true;
    }
  }, [data?.allDone]);

  if (isLoading || !data || data.allDone) return null;

  const stepDone: Record<StepKey, boolean> = {
    checkin: data.checkinDone,
    integration: data.integrationDone,
    invite: data.inviteDone,
  };

  return (
    <section
      data-testid="activation-hero"
      style={{
        padding: 20,
        marginBottom: 24,
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
        borderRadius: 16,
        position: "relative",
        overflow: "hidden",
      }}
    >
      {/* Subtle gradient accent strip on the top edge per D17 */}
      <div
        aria-hidden
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 2,
          background: tokens.gradient.primary,
        }}
      />
      <div className="flex items-start justify-between mb-5 gap-4">
        <div>
          <span
            style={{
              font: '500 10px/1 "JetBrains Mono", ui-monospace, monospace',
              letterSpacing: "0.12em",
              textTransform: "uppercase",
              color: tokens.accent.violetLight,
              display: "block",
              marginBottom: 8,
            }}
          >
            Get started · 3 steps
          </span>
          <h2
            style={{
              font: '600 20px/1.3 Inter, system-ui, sans-serif',
              color: tokens.fg[1],
              marginBottom: 4,
            }}
          >
            Three things to do today.
          </h2>
          <p
            style={{
              font: '400 13px/1.5 Inter, system-ui, sans-serif',
              color: tokens.fg[4],
            }}
          >
            Each step turns on a layer of Pace. Pick the easiest first.
          </p>
        </div>
        <Link href="/pace">
          <span
            className="cursor-pointer inline-flex items-center gap-1.5 shrink-0"
            style={{
              padding: "8px 14px",
              borderRadius: 10,
              background: tokens.gradient.primary,
              color: tokens.bg.canvas,
              font: '600 12px/1 Inter, system-ui, sans-serif',
              boxShadow: tokens.gradient.primaryShadow,
            }}
          >
            <Sparkles size={13} />
            Get started with Pace
          </span>
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {STEPS.map(({ key, title, description, href, Icon }) => {
          const done = stepDone[key];
          return (
            <Link
              key={key}
              href={href}
              onClick={() => posthog.capture("activation_step_clicked", { step: key })}
            >
              <div
                data-testid={`activation-step-${key}`}
                data-done={done ? "1" : "0"}
                className="group flex items-start gap-3 rounded-xl p-4 transition-colors cursor-pointer"
                style={{
                  border: `1px solid ${done ? tokens.status.success : tokens.border.default}`,
                  background: done ? `${tokens.status.success}0F` : tokens.bg.elevated,
                }}
              >
                <div
                  className="shrink-0 inline-flex items-center justify-center"
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 10,
                    background: done ? `${tokens.status.success}1F` : `${tokens.accent.violet}1A`,
                    color: done ? tokens.status.successLight : tokens.accent.violetLight,
                    backgroundImage: done ? undefined : tokens.gradient.primary,
                  }}
                >
                  {done ? <Check size={16} color={tokens.bg.canvas} /> : <Icon size={16} color={tokens.bg.canvas} />}
                </div>
                <div className="flex-1 min-w-0">
                  <div
                    style={{
                      font: '600 13px/1.3 Inter, system-ui, sans-serif',
                      color: done ? tokens.status.successLight : tokens.fg[1],
                      marginBottom: 2,
                    }}
                  >
                    {title}
                  </div>
                  <div
                    style={{
                      font: '400 12px/1.4 Inter, system-ui, sans-serif',
                      color: tokens.fg[4],
                    }}
                  >
                    {description}
                  </div>
                </div>
                {!done && (
                  <ChevronRight
                    size={16}
                    className="shrink-0 mt-1"
                    style={{ color: tokens.fg.muted }}
                  />
                )}
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
