export { ONBOARDING_FIRST_QUESTION } from "@shared/onboarding";

export const onboardingCopy = {
  conversation: {
    errors: {
      generic: "Something went wrong. Try again?",
      aiUnavailable: "I cannot answer right now. Send that again in a minute.",
      // The provider refused the key (401 or 403): retrying never helps.
      aiKeyRejected: "I cannot answer right now because of a problem on our side. Try again later.",
      aiKeyRejectedSelfHosted:
        "The AI provider turned down this server's AI key, so I cannot answer. Check the key in the server's .env file and restart it.",
      draftFailed: "I could not draft the strategy. Let us try one more time.",
    },
    // A self-hosted server with no AI key cannot run the interview. Shown
    // above the composer, and as Pace's line if a reply or a draft is refused.
    // Never on Cloud: there a missing key is ours to fix, so Pace says aiUnavailable.
    aiNotConfigured:
      "Pace has no AI key on this server yet, so this interview cannot run. Add a key to the server's .env file (see .env.example) and restart it. You can also start below with one to three Key Results or with sample data, and add a key later.",
    sampleData: {
      prompt: "Want to look around first?",
      action: "Start with sample data",
      pending: "Creating sample data",
      failed: "The sample data could not be created. Try again?",
    },
    // The way in with no interview, offered under the composer in every edition.
    quickStart: {
      prompt: "Rather write your goals yourself?",
      action: "Start with one to three Key Results",
    },
  },
  // /onboarding/goals: Key Results first, then GitHub, then pull requests.
  quickStart: {
    stamp: "Quick start",
    eyebrow: "Setup",
    title: "Start with one to three Key Results.",
    intro:
      "Enter at least one goal. Optionally connect GitHub, then match pull requests to goals yourself or ask Pace to sort them. Everything here can be changed later from Plans.",
    loadFailed: "This page could not load what is already set up. Reload to try again.",
    keyResults: {
      heading: "1. Key Results",
      hint: "A Key Result is a number you want to move, like trial to paid conversion from 8 to 15 percent. Leave From and To empty and it is tracked from 0 to 100 percent. Leave only From empty and your first check-in sets it.",
      title: (n: number) => `Key Result ${n}`,
      from: "From",
      to: "To",
      unit: "Unit",
      save: "Save Key Results",
      saving: "Saving",
      errors: {
        needOne: "Write at least one Key Result.",
        tooShort: "A Key Result needs at least two characters.",
        needTitle: "Name this Key Result, or clear its numbers.",
        needNumber: "Use a number here.",
        needTo: "Add where this number should end, or leave both numbers empty.",
        failed: "Your Key Results could not be saved. Try again?",
        alreadySetUp: "This workspace is already set up. Add Key Results from Plans.",
      },
      saved: (count: number, planName: string) =>
        `${count} ${count === 1 ? "Key Result" : "Key Results"} in the plan ${planName}.`,
      savedAcrossPlans: (count: number) => `${count} Key Results in your live plans.`,
      openPlan: "Open the plan",
      openPlans: "Open Plans",
    },
    // The goal owner invite, asked once the Key Results exist. Owners and
    // admins only: they are who can invite.
    owner: {
      label: (count: number) => (count === 1 ? "Who owns this Key Result?" : "Who owns these Key Results?"),
      hint: (workspace: string) =>
        `If it is someone who is not here yet, their email address sends them an invitation in your name to join ${workspace}. Nothing is sent until you press the button, and you stay the owner until they join.`,
      send: "Send the invitation",
      sending: "Sending",
      sent: (email: string) => `Invitation sent to ${email}. They join as a workspace editor and take ownership of the selected Key Results.`,
      made: (email: string) => `Invitation made for ${email}. They join as a workspace editor and take ownership of the selected Key Results.`,
      errors: {
        invalid: "Enter an email address.",
        member: "That person is already in this workspace. The Key Result's own page can make them its owner.",
        failed: "The invitation could not be sent. Try again?",
      },
    },
    github: {
      heading: "2. GitHub",
      text: "GitHub asks which repositories to share, then sends you back here.",
      afterKeyResults: "Save your Key Results first, so nothing you typed is lost on the way to GitHub.",
      connect: "Connect GitHub",
      connecting: "Opening GitHub",
      connected: "GitHub is connected.",
      notConfigured:
        "This server has no GitHub App yet, so there is nothing to connect to. The connectors guide in the docs folder walks through adding one. Your Key Results work without it.",
      unreachable: "The link to GitHub could not be made. Try again?",
    },
    pullRequests: {
      heading: "3. Pull requests",
      waiting: "Pull requests show here once your Key Results are saved and GitHub is connected.",
    },
    finish: "Open your dashboard",
    back: "Back to the interview",
    // A self-hosted server opens here first (Onboarding.tsx), so the interview is the other way in.
    interview: "Or let Pace interview you",
    // No AI key: the interview cannot run, and its page still offers sample data.
    sampleData: "Or look around with sample data",
  },
  success: {
    editableHint:
      "Edit Objectives and Key Results later in Plans. After saving, open a Key Result to add an Initiative.",
    // A draft Key Result's caption: where its baseline came from. A number the
    // user stated gets no caption.
    baselineRead: (source: string) => `Baseline read from ${source}`,
    noBaseline: "No baseline yet",
    noBaselineSome: (n: number) =>
      `${n} ${n === 1 ? "Key Result has" : "Key Results have"} no baseline yet. I only fill in a starting number I read from a connected tool or one you told me. Your first check-in on each one sets it.`,
    noBaselineAll:
      "None of these Key Results has a baseline yet, which is normal before you start tracking them. Your first check-in on each one sets where it starts.",
  },
  activation: {
    title: "Three things to do today.",
    steps: {
      logCheckin: "Log a check-in on a Key Result.",
      connectIntegration: "Connect Jira, Linear, or GitHub so Pace can see your work.",
      inviteTeam: "Invite a teammate so they can join the loop.",
    },
  },
} as const;
