import { BRAND } from "@shared/brand";

export const settingsCopy = {
  title: "Settings",
  generalLead: "Manage your profile, workspace, and account preferences.",
  generalHeadline: "How Pace watches, and who sees what.",
  howPaceBehaves: "How Pace behaves",
  profileTitle: "Your profile",
  profileLead: "How you appear on objectives, check-ins and decisions.",
  planCard: {
    upgrade: "Upgrade plan",
    manage: "Plan and usage",
    // The "what you get" column of the pricing table.
    tierLine: {
      free: "One team and a monthly cap on Pace answers.",
      pro: "Up to 3 teams, Slack, Pace memory and drift alerts.",
      pro_plus: "Every paid feature and unlimited teams.",
      enterprise: "A custom plan.",
    },
    // The free edition's line under the Settings nav.
    cloudNote: "Get alerts and Pace memory on Cloud.",
  },
  sections: {
    general: "General",
    profile: "Profile",
    workspace: "Workspace",
    preferences: "Preferences",
    notifications: "Notifications",
    integrations: "Integrations",
    teamMembers: "Team members",
    billing: "Billing & plans",
    security: "Security",
    auditLog: "Audit log",
    aiUsage: "AI usage",
    apiKeys: "API keys",
    teams: "Teams",
    danger: "Danger zone",
  },
  cards: {
    profile: {
      title: "Profile",
      subtitle: "Your name, avatar, and contact info.",
      avatarHelp: "Pick an avatar from the options below.",
      ssoNote: "Email is managed by your SSO provider.",
    },
    workspace: {
      title: "Workspace",
      subtitle: "Branding and workspace-wide defaults.",
      paceTitle: "Pace is enabled for this workspace",
      paceSubtitle:
        "AI nudges, drift detection, and decision capture across all your teams.",
    },
    preferences: {
      title: "Preferences",
      subtitle: "How the app shows up for you.",
    },
    teamMembers: {
      title: "Team members",
      subtitle: "Who's in your workspace, what they can do, and who Pace nudges.",
      emptyTitle: "No teammates yet",
      emptyBody:
        "Members you invite here see Plans for the teams you assign. Ask Pace to suggest who to add first, or invite manually.",
      paceSaysSmallTeam:
        "Small team? Pace becomes more useful with 3+ contributors: drift signal sharpens once different teams own different KRs.",
    },
    notifications: {
      title: "Notifications",
      subtitle:
        `How and when Pace and ${BRAND.name} reach out about your work: drift, mentions, and weekly check-ins.`,
      paceSays:
        "Most teams keep at-risk-initiative emails on. That's how blockers surface within 24h instead of the next standup.",
      // Shown under the alert rows when the workspace's plan sends no alert emails.
      alertEmailsOff: "This workspace's plan sends no alert emails. These alerts still show in the app.",
      // Under the Friday digest heading: what the mail is, and who gets it unasked.
      digest:
        "What moved toward your Key Results this week, by email on Fridays at 9:00 in the workspace's time zone. Owners and admins get it unless they turn it off; anyone else can turn it on.",
      // Shown instead of a working switch when the workspace's plan has no digest.
      digestOff: "This workspace's plan sends no Friday digest.",
    },
    integrations: {
      title: "Integrations",
      subtitle:
        "Configure how Pace and your bot send updates to connected channels. Change defaults without leaving Settings.",
      noSourcesYet: "No sources yet. Pace reads more with each one.",
      manageSources: "Manage sources",
      revokeConfirm: {
        title: "Revoke this source?",
        description:
          "Pace stops reading from it immediately. You can reconnect any time from Manage sources.",
        confirm: "Yes, revoke",
        cancel: "Cancel",
      },
    },
    security: {
      title: "Security",
      subtitle: "Account access and authentication.",
      changePassword: {
        title: "Change password",
        description:
          "Use a passphrase you don't reuse anywhere else. We hash with bcrypt, so even we can't read it.",
        currentLabel: "Current password",
        newLabel: "New password",
        confirmLabel: "Confirm new password",
        requirement: "At least 8 characters.",
        submit: "Change password",
        success: "Password changed. You're still signed in.",
      },
      twoFactor: {
        title: "Two-factor authentication",
        comingSoon:
          "TOTP / Authenticator app support is on the post-beta roadmap. Until then, your account is protected by password + email-link recovery.",
      },
    },
    billing: {
      title: "Billing & Plans",
      subtitle: "Your plan and this month's Pace usage.",
      // No card form yet (the pricing page says so): a plan change is asked for here.
      paceSays: "Token usage resets monthly. To change plan, ask from this page and we set it up with you.",
    },
    auditLog: {
      title: "Audit log",
      subtitle: "Workspace activity history. Filter by action type and user.",
      paceSays:
        "I keep this trail because it's the easiest way to answer 'who changed what, when?' Disconnects, role changes, and OKR edits all land here.",
      actionFilterLabel: "Filter by action",
    },
    aiUsage: {
      title: "AI usage",
      subtitle: "Token consumption, model distribution, recent requests.",
      paceSays:
        "Pace Basic tokens count 1×. Pace Advanced tokens count 5×. Bigger asks (OKR generation, deep analysis) route to Pace Advanced automatically.",
    },
    apiKeys: {
      title: "API keys",
      subtitle: `Issue and revoke API keys for the ${BRAND.name} control plane.`,
      paceSays:
        "Each key is shown in full exactly once on creation. After that I only store a hashed prefix. Store the full value in your secrets manager immediately.",
    },
    teams: {
      title: "Teams",
      subtitle:
        "Group people who plan together. Each team owns its OKRs and roadmap.",
      paceSays: {
        intro:
          "Plans, OKRs, and initiatives can be scoped to a team. The Company team is your default. It's where workspace-wide goals live.",
        empty:
          "You don't have any teams beyond Company yet. Create one when a group needs its own goals separate from the workspace at large.",
      },
      // Shown in place of the create button once the plan's team count is used up.
      limit: (max: number) =>
        max === 1 ? "This workspace's plan has one team." : `This workspace's plan has ${max} teams.`,
      create: {
        title: "New team",
        description:
          "Teams hold OKRs, plans, and initiatives that a specific group owns.",
        nameLabel: "Team name",
        namePlaceholder: "e.g. Design Systems",
        descLabel: "Purpose (optional)",
        descPlaceholder: "What does this team focus on?",
        colorLabel: "Color",
        submit: "Create team",
      },
      edit: {
        title: "Edit team",
        description: "Update this team's name, purpose, or color.",
        submit: "Save changes",
      },
      delete: {
        title: "Delete team?",
        description:
          "This will remove the team. Plans and OKRs scoped to it stay in place but become unscoped. This can't be undone.",
        confirm: "Delete team",
      },
    },
    danger: {
      title: "Danger zone",
      subtitle: "Destructive actions live here.",
      deleteTitle: "Delete account",
      deleteSubtitle:
        "Permanent. Removes all your strategy data, decisions, and Pace history.",
      deleteCta: "Delete",
      confirmTitle: "Delete your account?",
      confirmDescription:
        "This will permanently remove your strategy data, decisions, and Pace history. This action cannot be undone.",
      confirmCancel: "Cancel",
      confirmConfirm: "Delete account",
      comingSoon: "Account deletion is coming soon. Contact support for help in the meantime.",
    },
  },
  preferences: {
    density: {
      label: "Density",
      help: "How tightly cards and tables pack on screen.",
      options: { compact: "Compact", comfortable: "Comfortable", spacious: "Spacious" },
    },
    defaultView: {
      label: "Default view",
      help: "Where you land when you click 'Dashboard' in the sidebar.",
      options: {
        strategy: "Strategic dashboard",
        team: "Team dashboard",
      },
    },
    timezone: {
      label: "Time zone",
      help: "Used for due dates, check-in reminders, and activity feed timestamps.",
      placeholder: "Select a timezone",
    },
    theme: {
      label: "Theme",
      value: "Light",
      note: "One light editorial theme.",
    },
    replayTour: "Replay product tour",
    replayTourSubtitle: "Walk through the in-app tour again.",
    resetHints: "Reset dismissed hints",
    resetHintsSubtitle:
      "Bring back PaceSays nudges, the since-last-visit strip, roadmap right-click hints and Pace's where we left off card.",
    resetHintsButton: "Reset hints",
    resetHintsToast: "Hints will reappear next time their surface loads.",
  },
} as const;

/**
 * IANA timezone subset for the Time zone select. Users not in this list can
 * still be displayed by exact value (we render the raw string if it doesn't
 * match an option).
 */
export const TIMEZONE_OPTIONS = [
  { value: "Pacific/Auckland", label: "Auckland (UTC+12/13)" },
  { value: "Australia/Sydney", label: "Sydney (UTC+10/11)" },
  { value: "Asia/Tokyo", label: "Tokyo (UTC+9)" },
  { value: "Asia/Shanghai", label: "Shanghai (UTC+8)" },
  { value: "Asia/Singapore", label: "Singapore (UTC+8)" },
  { value: "Asia/Dubai", label: "Dubai (UTC+4)" },
  { value: "Asia/Amman", label: "Amman (UTC+3)" },
  { value: "Europe/Istanbul", label: "Istanbul (UTC+3)" },
  { value: "Europe/Paris", label: "Paris (UTC+1/2)" },
  { value: "Europe/Berlin", label: "Berlin (UTC+1/2)" },
  { value: "Europe/London", label: "London (UTC+0/1)" },
  { value: "UTC", label: "UTC" },
  { value: "America/New_York", label: "New York (UTC-5/4)" },
  { value: "America/Chicago", label: "Chicago (UTC-6/5)" },
  { value: "America/Denver", label: "Denver (UTC-7/6)" },
  { value: "America/Los_Angeles", label: "Los Angeles (UTC-8/7)" },
] as const;

