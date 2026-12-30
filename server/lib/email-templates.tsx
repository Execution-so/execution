import {
  Html,
  Head,
  Body,
  Container,
  Section,
  Text,
  Button,
  Hr,
  Img,
  render,
} from "@react-email/components";
import * as React from "react";
import { BRAND } from "@shared/brand";
import { TIER_NAMES } from "@shared/tiers";

// ============================================================================
// SHARED STYLES
// ============================================================================

export const baseStyle = {
  html: {
    width: "100%",
    height: "100%",
  },
  body: {
    backgroundColor: "#FBFAF8",
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    margin: "0",
    padding: "0",
    width: "100%",
    minHeight: "100%",
    WebkitTextSizeAdjust: "100%",
  },
  container: {
    maxWidth: "560px",
    margin: "0 auto",
    padding: "40px 20px",
  },
  logo: {
    display: "block" as const,
    margin: "0 auto 32px",
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: "12px",
    border: "1px solid #E7E2DA",
    padding: "32px",
  },
  heading: {
    fontSize: "20px",
    fontWeight: "600" as const,
    color: "#1C1A17",
    fontFamily: "'Gloock', Georgia, serif",
    margin: "0 0 8px 0",
  },
  text: {
    fontSize: "14px",
    lineHeight: "24px",
    color: "#4A453F",
    margin: "0 0 16px 0",
  },
  button: {
    backgroundColor: "#1C1A17",
    borderRadius: "8px",
    color: "#FBFAF8",
    fontSize: "14px",
    fontWeight: "600" as const,
    textDecoration: "none",
    textAlign: "center" as const,
    display: "inline-block",
    padding: "12px 24px",
  },
  hr: {
    borderColor: "#E7E2DA",
    margin: "24px 0",
  },
  footer: {
    fontSize: "12px",
    color: "#6D665F",
    textAlign: "center" as const,
    marginTop: "32px",
  },
  listItem: {
    fontSize: "14px",
    lineHeight: "28px",
    color: "#4A453F",
    margin: "0",
  },
  statusSteady: "#2F6B4F",
  statusCaution: "#7F5A12",
  statusDrift: "#A93F26",
};

export function EmailLogo() {
  const appUrl = process.env.APP_URL || BRAND.url;
  return <Img src={`${appUrl}/logo-email.png`} width="124" height="56" alt={BRAND.name} style={baseStyle.logo} />;
}

// ============================================================================
// 1. INVITATION EMAIL
// ============================================================================

interface InvitationEmailProps {
  inviterName: string;
  workspaceName: string;
  role: string;
  acceptUrl: string;
}

function InvitationEmail({ inviterName, workspaceName, role, acceptUrl }: InvitationEmailProps) {
  return (
    <Html style={baseStyle.html}>
      <Head />
      <Body style={baseStyle.body}>
        <Container style={baseStyle.container}>
          <EmailLogo />
          <Section style={baseStyle.card}>
            <Text style={baseStyle.heading}>You're invited to join {workspaceName}</Text>
            <Text style={baseStyle.text}>
              {inviterName} has invited you to join <strong style={{ color: "#1C1A17" }}>{workspaceName}</strong> as
              a{role === "admin" ? "n" : ""} <strong style={{ color: "#1C1A17" }}>{role}</strong>.
            </Text>
            <Text style={baseStyle.text}>
              {`${BRAND.name} helps teams turn strategy into execution with OKRs, initiatives, and AI-powered insights.`}
            </Text>
            <Section style={{ textAlign: "center", margin: "24px 0" }}>
              <Button style={baseStyle.button} href={acceptUrl}>
                Accept Invitation
              </Button>
            </Section>
            <Hr style={baseStyle.hr} />
            <Text style={{ ...baseStyle.text, fontSize: "12px" }}>
              This invitation expires in 7 days. If you didn't expect this, you can safely ignore it.
            </Text>
          </Section>
          <Text style={baseStyle.footer}>{`${BRAND.name} · Strategy to Execution`}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function renderInvitationEmail(props: InvitationEmailProps): Promise<string> {
  return render(<InvitationEmail {...props} />, { pretty: false });
}

// ============================================================================
// 1b. GOAL OWNER INVITE: the same invitation, worded in the sender's name
// ============================================================================

interface GoalOwnerInviteEmailProps {
  inviterName: string;
  workspaceName: string;
  /** Titles of the Key Results the reader was named the owner of. At least one. */
  goals: string[];
  acceptUrl: string;
}

// The reader has not seen the app, so a Key Result is a goal here.
const goalCount = (goals: string[]) => (goals.length === 1 ? "a goal" : `${goals.length} goals`);

/** One line, safe as a mail subject: a title can hold line breaks, a header cannot. */
export function goalOwnerInviteSubject(inviterName: string, goals: string[]): string {
  const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
  const what = goals.length === 1 ? `"${oneLine(goals[0]).slice(0, 80)}"` : goalCount(goals);
  return `${oneLine(inviterName)} named you the owner of ${what} on ${BRAND.name}`;
}

function GoalOwnerInviteEmail({ inviterName, workspaceName, goals, acceptUrl }: GoalOwnerInviteEmailProps) {
  return (
    <Html style={baseStyle.html}>
      <Head />
      <Body style={baseStyle.body}>
        <Container style={baseStyle.container}>
          <EmailLogo />
          <Section style={baseStyle.card}>
            <Text style={baseStyle.heading}>
              {inviterName} named you the owner of {goalCount(goals)}
            </Text>
            <Text style={baseStyle.text}>
              {inviterName} keeps the goals of <strong style={{ color: "#1C1A17" }}>{workspaceName}</strong> in{" "}
              {BRAND.name}, next to the pull requests that serve them, and named you as the owner of:
            </Text>
            {goals.map((goal, i) => (
              <Text key={i} style={baseStyle.listItem}>
                • {goal}
              </Text>
            ))}
            <Text style={{ ...baseStyle.text, marginTop: "16px" }}>
              Joining shows you the work shipped toward {goals.length === 1 ? "it" : "them"}, and lets you record where
              the number stands.
            </Text>
            <Section style={{ textAlign: "center", margin: "24px 0" }}>
              <Button style={baseStyle.button} href={acceptUrl}>
                Join {workspaceName}
              </Button>
            </Section>
            <Hr style={baseStyle.hr} />
            <Text style={{ ...baseStyle.text, fontSize: "12px" }}>
              This invitation expires in 7 days. A reply to this email goes to {inviterName}. If you did not expect it,
              you can ignore it.
            </Text>
          </Section>
          <Text style={baseStyle.footer}>{BRAND.name}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function renderGoalOwnerInviteEmail(props: GoalOwnerInviteEmailProps): Promise<string> {
  return render(<GoalOwnerInviteEmail {...props} />, { pretty: false });
}

// ============================================================================
// 2. VERIFY EMAIL
// ============================================================================

interface VerifyEmailProps {
  userName: string;
  verifyUrl: string;
}

function VerifyEmail({ userName, verifyUrl }: VerifyEmailProps) {
  return (
    <Html style={baseStyle.html}>
      <Head />
      <Body style={baseStyle.body}>
        <Container style={baseStyle.container}>
          <EmailLogo />
          <Section style={baseStyle.card}>
            <Text style={baseStyle.heading}>Verify your email</Text>
            <Text style={baseStyle.text}>
              Hi {userName}, please verify your email address to complete your account setup.
            </Text>
            <Section style={{ textAlign: "center", margin: "24px 0" }}>
              <Button style={baseStyle.button} href={verifyUrl}>
                Verify Email Address
              </Button>
            </Section>
            <Hr style={baseStyle.hr} />
            <Text style={{ ...baseStyle.text, fontSize: "12px" }}>
              This link expires in 24 hours. If you didn't create an account, you can safely ignore this.
            </Text>
          </Section>
          <Text style={baseStyle.footer}>{`${BRAND.name} · Strategy to Execution`}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function renderVerifyEmail(props: VerifyEmailProps): Promise<string> {
  return render(<VerifyEmail {...props} />, { pretty: false });
}

// ============================================================================
// 3. PASSWORD RESET EMAIL
// ============================================================================

interface PasswordResetEmailProps {
  userName: string;
  resetUrl: string;
}

function PasswordResetEmail({ userName, resetUrl }: PasswordResetEmailProps) {
  return (
    <Html style={baseStyle.html}>
      <Head />
      <Body style={baseStyle.body}>
        <Container style={baseStyle.container}>
          <EmailLogo />
          <Section style={baseStyle.card}>
            <Text style={baseStyle.heading}>Reset your password</Text>
            <Text style={baseStyle.text}>
              Hi {userName}, we received a request to reset your password. Click the button below to choose a new one.
            </Text>
            <Section style={{ textAlign: "center", margin: "24px 0" }}>
              <Button style={baseStyle.button} href={resetUrl}>
                Reset Password
              </Button>
            </Section>
            <Hr style={baseStyle.hr} />
            <Text style={{ ...baseStyle.text, fontSize: "12px" }}>
              This link expires in 1 hour. If you didn't request this, your account is safe and no action is needed.
            </Text>
          </Section>
          <Text style={baseStyle.footer}>{`${BRAND.name} · Strategy to Execution`}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function renderPasswordResetEmail(props: PasswordResetEmailProps): Promise<string> {
  return render(<PasswordResetEmail {...props} />, { pretty: false });
}

// ============================================================================
// 4. CHECK-IN REMINDER EMAIL
// ============================================================================

interface CheckinReminderEmailProps {
  userName: string;
  workspaceName: string;
  pendingKRs: { title: string; status: string }[];
  checkinUrl: string;
}

function CheckinReminderEmail({ userName, workspaceName, pendingKRs, checkinUrl }: CheckinReminderEmailProps) {
  return (
    <Html style={baseStyle.html}>
      <Head />
      <Body style={baseStyle.body}>
        <Container style={baseStyle.container}>
          <EmailLogo />
          <Section style={baseStyle.card}>
            <Text style={baseStyle.heading}>Time to check in</Text>
            <Text style={baseStyle.text}>
              Hi {userName}, it's check-in time for <strong style={{ color: "#1C1A17" }}>{workspaceName}</strong>.
              You have {pendingKRs.length} key result{pendingKRs.length !== 1 ? "s" : ""} awaiting an update:
            </Text>
            {pendingKRs.slice(0, 5).map((kr, i) => (
              <Text key={i} style={baseStyle.listItem}>
                {"\u2022"} {kr.title}: <span style={{ color: kr.status === "at_risk" ? baseStyle.statusCaution : kr.status === "behind" ? baseStyle.statusDrift : baseStyle.statusSteady }}>{kr.status.replace("_", " ")}</span>
              </Text>
            ))}
            {pendingKRs.length > 5 && (
              <Text style={{ ...baseStyle.text, fontStyle: "italic" }}>
                ...and {pendingKRs.length - 5} more
              </Text>
            )}
            <Section style={{ textAlign: "center", margin: "24px 0" }}>
              <Button style={baseStyle.button} href={checkinUrl}>
                Update Progress
              </Button>
            </Section>
          </Section>
          <Text style={baseStyle.footer}>{`${BRAND.name} · Strategy to Execution`}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function renderCheckinReminderEmail(props: CheckinReminderEmailProps): Promise<string> {
  return render(<CheckinReminderEmail {...props} />, { pretty: false });
}

// ============================================================================
// 5. ALERT DIGEST EMAIL
// ============================================================================

interface AlertDigestEmailProps {
  userName: string;
  workspaceName: string;
  alerts: { title: string; description: string; severity: string }[];
  dashboardUrl: string;
}

function AlertDigestEmail({ userName, workspaceName, alerts, dashboardUrl }: AlertDigestEmailProps) {
  const severityColor = (s: string) =>
    s === "high" ? baseStyle.statusDrift : s === "medium" ? baseStyle.statusCaution : baseStyle.statusSteady;

  return (
    <Html style={baseStyle.html}>
      <Head />
      <Body style={baseStyle.body}>
        <Container style={baseStyle.container}>
          <EmailLogo />
          <Section style={baseStyle.card}>
            <Text style={baseStyle.heading}>Alert Digest: {workspaceName}</Text>
            <Text style={baseStyle.text}>
              Hi {userName}, here are the latest alerts for your workspace:
            </Text>
            {alerts.slice(0, 10).map((alert, i) => (
              <Section key={i} style={{ marginBottom: "12px" }}>
                <Text style={{ ...baseStyle.listItem, fontWeight: "600", color: severityColor(alert.severity) }}>
                  {"\u25CF"} {alert.title}
                </Text>
                <Text style={{ ...baseStyle.text, marginLeft: "16px", marginTop: "2px", marginBottom: "8px" }}>
                  {alert.description}
                </Text>
              </Section>
            ))}
            {alerts.length > 10 && (
              <Text style={{ ...baseStyle.text, fontStyle: "italic" }}>
                ...and {alerts.length - 10} more alerts
              </Text>
            )}
            <Section style={{ textAlign: "center", margin: "24px 0" }}>
              <Button style={baseStyle.button} href={dashboardUrl}>
                View Dashboard
              </Button>
            </Section>
          </Section>
          <Text style={baseStyle.footer}>{`${BRAND.name} · Strategy to Execution`}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function renderAlertDigestEmail(props: AlertDigestEmailProps): Promise<string> {
  return render(<AlertDigestEmail {...props} />, { pretty: false });
}

// ============================================================================
// 6. BETA APPROVAL EMAIL
// ============================================================================

interface BetaApprovalEmailProps {
  email: string;
  companyName: string;
  signupUrl: string;
}

function BetaApprovalEmail({ email, companyName, signupUrl }: BetaApprovalEmailProps) {
  return (
    <Html style={baseStyle.html}>
      <Head />
      <Body style={baseStyle.body}>
        <Container style={baseStyle.container}>
          <EmailLogo />
          <Section style={baseStyle.card}>
            <Text style={baseStyle.heading}>{`Welcome to ${BRAND.name} Beta!`}</Text>
            <Text style={baseStyle.text}>
              Great news: your beta application for <strong style={{ color: "#1C1A17" }}>{companyName}</strong>{` has been approved! You now have access to ${BRAND.name}'s AI-powered strategy-to-execution platform.`}
            </Text>
            <Text style={baseStyle.text}>
              Click the button below to create your account and start setting up your workspace.
            </Text>
            <Section style={{ textAlign: "center", margin: "24px 0" }}>
              <Button style={{ ...baseStyle.button, backgroundColor: "#4ADE80", color: "#000000" }} href={signupUrl}>
                Create Your Account
              </Button>
            </Section>
            <Hr style={baseStyle.hr} />
            <Text style={{ ...baseStyle.text, fontSize: "12px" }}>
              This invitation was sent to {email}. If you didn't apply for beta access, you can safely ignore this email.
            </Text>
          </Section>
          <Text style={baseStyle.footer}>{`${BRAND.name} · Strategy to Execution`}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function renderBetaApprovalEmail(props: BetaApprovalEmailProps): Promise<string> {
  return render(<BetaApprovalEmail {...props} />, { pretty: false });
}

// ============================================================================
// 7. INITIATIVE ASSIGNED EMAIL
// ============================================================================

interface InitiativeAssignedEmailProps {
  recipientName: string;
  initiativeTitle: string;
  workspaceName: string;
  assignerName: string;
  initiativeUrl: string;
}

function InitiativeAssignedEmail({
  recipientName,
  initiativeTitle,
  workspaceName,
  assignerName,
  initiativeUrl,
}: InitiativeAssignedEmailProps) {
  return (
    <Html style={baseStyle.html}>
      <Head />
      <Body style={baseStyle.body}>
        <Container style={baseStyle.container}>
          <EmailLogo />
          <Section style={baseStyle.card}>
            <Text style={baseStyle.heading}>You've been assigned to an initiative</Text>
            <Text style={baseStyle.text}>Hi {recipientName},</Text>
            <Text style={baseStyle.text}>
              <strong style={{ color: "#1C1A17" }}>{assignerName}</strong> added you as an
              assignee on <strong style={{ color: "#1C1A17" }}>{initiativeTitle}</strong> in the{" "}
              <strong style={{ color: "#1C1A17" }}>{workspaceName}</strong> workspace.
            </Text>
            <Section style={{ textAlign: "center", margin: "24px 0" }}>
              <Button style={baseStyle.button} href={initiativeUrl}>
                View initiative
              </Button>
            </Section>
            <Hr style={baseStyle.hr} />
            <Text style={{ ...baseStyle.text, fontSize: "12px" }}>
              You can manage notification preferences in your account settings.
            </Text>
          </Section>
          <Text style={baseStyle.footer}>{`${BRAND.name} · Strategy to Execution`}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function renderInitiativeAssignedEmail(
  props: InitiativeAssignedEmailProps
): Promise<string> {
  return render(<InitiativeAssignedEmail {...props} />, { pretty: false });
}

// ============================================================================
// 8. ACTION PROPOSED EMAIL
// ============================================================================

interface ActionProposedEmailProps {
  recipientName: string;
  /** Pace, or the agent member that proposed it. */
  proposerName?: string;
  /** What Pace proposes, in the Activity page's words ("Jira Issues"). */
  actionLabel: string;
  workspaceName: string;
  activityUrl: string;
}

function ActionProposedEmail({
  recipientName,
  proposerName = "Pace",
  actionLabel,
  workspaceName,
  activityUrl,
}: ActionProposedEmailProps) {
  return (
    <Html style={baseStyle.html}>
      <Head />
      <Body style={baseStyle.body}>
        <Container style={baseStyle.container}>
          <EmailLogo />
          <Section style={baseStyle.card}>
            <Text style={baseStyle.heading}>{`${proposerName} proposed an action`}</Text>
            <Text style={baseStyle.text}>Hi {recipientName},</Text>
            <Text style={baseStyle.text}>
              {`${proposerName} proposed `}
              <strong style={{ color: "#1C1A17" }}>{actionLabel}</strong> in the{" "}
              <strong style={{ color: "#1C1A17" }}>{workspaceName}</strong> workspace. Nothing runs until
              someone approves it.
            </Text>
            <Section style={{ textAlign: "center", margin: "24px 0" }}>
              <Button style={baseStyle.button} href={activityUrl}>
                Review the action
              </Button>
            </Section>
            <Hr style={baseStyle.hr} />
            <Text style={{ ...baseStyle.text, fontSize: "12px" }}>
              You can manage notification preferences in your account settings.
            </Text>
          </Section>
          <Text style={baseStyle.footer}>{`${BRAND.name} · Strategy to Execution`}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function renderActionProposedEmail(props: ActionProposedEmailProps): Promise<string> {
  return render(<ActionProposedEmail {...props} />, { pretty: false });
}

// ============================================================================
// 9. WATCH RULE FIRED EMAIL
// ============================================================================

interface WatchRuleFiredEmailProps {
  recipientName: string;
  /** What happened ("'Grow ARR' has had no check-in for 14 days."). */
  title: string;
  /** The watch's name, and what happened to its Slack DM when it has one. */
  detail: string;
  workspaceName: string;
  watchesUrl: string;
}

function WatchRuleFiredEmail({ recipientName, title, detail, workspaceName, watchesUrl }: WatchRuleFiredEmailProps) {
  return (
    <Html style={baseStyle.html}>
      <Head />
      <Body style={baseStyle.body}>
        <Container style={baseStyle.container}>
          <EmailLogo />
          <Section style={baseStyle.card}>
            <Text style={baseStyle.heading}>A watch fired</Text>
            <Text style={baseStyle.text}>Hi {recipientName},</Text>
            <Text style={baseStyle.text}>
              <strong style={{ color: "#1C1A17" }}>{title}</strong>
            </Text>
            <Text style={baseStyle.text}>
              {detail} This is a watch in the <strong style={{ color: "#1C1A17" }}>{workspaceName}</strong> workspace.
            </Text>
            <Section style={{ textAlign: "center", margin: "24px 0" }}>
              <Button style={baseStyle.button} href={watchesUrl}>
                See your watches
              </Button>
            </Section>
            <Hr style={baseStyle.hr} />
            <Text style={{ ...baseStyle.text, fontSize: "12px" }}>
              You can manage notification preferences in your account settings.
            </Text>
          </Section>
          <Text style={baseStyle.footer}>{`${BRAND.name} · Strategy to Execution`}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function renderWatchRuleFiredEmail(props: WatchRuleFiredEmailProps): Promise<string> {
  return render(<WatchRuleFiredEmail {...props} />, { pretty: false });
}

// ============================================================================
// 10. TRIAL END EMAILS (3 DAYS BEFORE AND ON EXPIRY)
// ============================================================================

export interface TrialEndEmailProps {
  kind: "ending_soon" | "ended";
  recipientName: string;
  workspaceName: string;
  endDateLabel: string;
  billingUrl: string;
  /** True only when enough time remains for Stripe Checkout to carry trial days (>48h). */
  carriesRemainingTrial?: boolean;
}

function TrialEndEmail({
  kind,
  recipientName,
  workspaceName,
  endDateLabel,
  billingUrl,
  carriesRemainingTrial = false,
}: TrialEndEmailProps) {
  const endingSoon = kind === "ending_soon";
  return (
    <Html style={baseStyle.html}>
      <Head />
      <Body style={baseStyle.body}>
        <Container style={baseStyle.container}>
          <EmailLogo />
          <Section style={baseStyle.card}>
            <Text style={baseStyle.heading}>
              {endingSoon ? `Your ${TIER_NAMES.pro} trial ends on ${endDateLabel}` : `Your ${TIER_NAMES.pro} trial ended`}
            </Text>
            <Text style={baseStyle.text}>Hi {recipientName},</Text>
            {endingSoon ? (
              <>
                <Text style={baseStyle.text}>
                  Your {TIER_NAMES.pro} trial for <strong style={{ color: "#1C1A17" }}>{workspaceName}</strong> ends on{" "}
                  <strong style={{ color: "#1C1A17" }}>{endDateLabel}</strong>. Without a paid plan, sync stops and the workspace stays read-only for at least 90 days before it may be deleted. To keep working, choose{" "}
                  {TIER_NAMES.pro} or {TIER_NAMES.pro_plus}.
                </Text>
                {carriesRemainingTrial && (
                  <Text style={baseStyle.text}>
                    {`If you pick a plan at least 48 hours before ${endDateLabel}, you keep the remaining trial days before the first charge.`}
                  </Text>
                )}
              </>
            ) : (
              <Text style={baseStyle.text}>
                Your {TIER_NAMES.pro} trial for <strong style={{ color: "#1C1A17" }}>{workspaceName}</strong> ended on{" "}
                <strong style={{ color: "#1C1A17" }}>{endDateLabel}</strong>. Sync and Pace are paused. Your workspace stays read-only for at least 90 days before it may be deleted. To keep working, choose {TIER_NAMES.pro} or {TIER_NAMES.pro_plus}.
              </Text>
            )}
            <Section style={{ textAlign: "center", margin: "24px 0" }}>
              <Button style={baseStyle.button} href={billingUrl}>
                Pick a plan
              </Button>
            </Section>
            <Hr style={baseStyle.hr} />
            <Text style={{ ...baseStyle.text, fontSize: "12px" }}>
              This billing notice was sent because you are an owner of {workspaceName}.
            </Text>
          </Section>
          <Text style={baseStyle.footer}>{`${BRAND.name} · Strategy to Execution`}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function renderTrialEndEmail(props: TrialEndEmailProps): Promise<string> {
  return render(<TrialEndEmail {...props} />, { pretty: false });
}
