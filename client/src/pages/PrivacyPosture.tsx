/**
 * Public-facing privacy posture page describing what GitHub data we read,
 * how we store it, and how to remove an installation.
 *
 * Linked from the GitHub install card and from the GitHub App marketplace
 * description.
 */

import { ShieldCheck, Github, Database, Trash2 } from "lucide-react";
import { PublicShell } from "@/components/public/PublicShell";
import { usePageMeta } from "@/hooks/use-page-meta";
import { BRAND } from "@shared/brand";

export default function PrivacyPosture() {
  usePageMeta({
    title: `GitHub privacy posture | ${BRAND.name}`,
    description: `Plain-language summary of what ${BRAND.name} does and does not do with your GitHub data.`,
    canonical: `${BRAND.url}/privacy-posture`,
  });

  return (
    <PublicShell>
      <article className="wrap band max-w-3xl mx-auto">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 rounded-(--r-md) flex items-center justify-center text-(--steady) bg-(--steady-tint) border border-(--steady-rule)">
            <ShieldCheck size={20} />
          </div>
          <h1 className="display">GitHub privacy posture</h1>
        </div>
        <p className="mt-(--s5) mb-(--s8) text-(length:--step-1)">
          Last updated 2026-04-07. Plain-language summary of what {BRAND.name} does and does not do with your GitHub data.
        </p>

        <Section icon={Github} title="What we read">
          <p>When you install the {BRAND.name} GitHub App on your organization, we receive webhook events for the repos you grant access to. From those events we read:</p>
          <ul>
            <li>Commit metadata: SHA, message, author name, timestamp, branch</li>
            <li>Pull request metadata: title, number, author, head/base branch, open/merged timestamps</li>
            <li>Deployment status events when state is success</li>
            <li>Release events when a release is published</li>
            <li>The list of repositories accessible to the installation</li>
          </ul>
        </Section>

        <Section icon={Database} title="What we never read">
          <p>We do not fetch or store:</p>
          <ul>
            <li><span className="text-(--ink-1)">Source code.</span> Not a single line. We never call the GitHub contents API for file blobs.</li>
            <li><span className="text-(--ink-1)">Pull request bodies.</span> Only PR titles. We made this trade-off because PR bodies are noisy and the marginal accuracy gain isn't worth the privacy cost.</li>
            <li><span className="text-(--ink-1)">Issue comments, review comments, or discussions.</span></li>
            <li><span className="text-(--ink-1)">User profiles, emails, or any data from outside the installed repos.</span></li>
          </ul>
        </Section>

        <Section icon={Database} title="How we use it">
          <p>The metadata above is used to:</p>
          <ul>
            <li>Compute the Shipping Pulse indicator (active / slowing / stalled / unmapped) for each strategic initiative</li>
            <li>Feed Execution Drift and Momentum Drift signals into the Drift Radar score</li>
            <li>Power AI-suggested mappings between commits and initiatives in the Pull Requests page, when you ask for them. When Pace classifies a commit, only the title text is sent to the language model.</li>
          </ul>
          <p>None of your GitHub metadata is used to train AI models or shared with any third party other than the language model provider for the AI suggestions feature, which has a no-training data policy.</p>
        </Section>

        <Section icon={Trash2} title="How to remove your data">
          <p>You have full control:</p>
          <ul>
            <li><span className="text-(--ink-1)">Uninstall the GitHub App</span> from your GitHub organization settings. We receive the deletion webhook and immediately remove the installation record.</li>
            <li><span className="text-(--ink-1)">Disconnect from inside {BRAND.name}</span> at any time from the Integrations page. This deletes all repo mappings for your workspace.</li>
            <li>Historical strategy events derived from your GitHub data remain in our database for analytics continuity, but they're scoped to your workspace and removed when you delete the workspace.</li>
          </ul>
        </Section>

        <Section icon={ShieldCheck} title="Permissions we ask for">
          <p>The {BRAND.name} GitHub App requests these permissions, all read-only:</p>
          <ul>
            <li><span className="text-(--ink-1)">Contents:</span> Read-only, required by GitHub for any other read permission, but we never fetch file contents.</li>
            <li><span className="text-(--ink-1)">Metadata:</span> Read-only, required, automatic.</li>
            <li><span className="text-(--ink-1)">Pull requests:</span> Read-only, for PR titles and timestamps.</li>
            <li><span className="text-(--ink-1)">Deployments:</span> Read-only, for deployment status events.</li>
          </ul>
          <p>That's it. We do not request write access of any kind. We do not request access to issues, actions, secrets, or settings.</p>
        </Section>

        <p className="caption mt-(--s7)">
          Questions or concerns about this posture? Email{" "}
          <a href={`mailto:${BRAND.privacyEmail}`} className="text-(--ed-accent) hover:underline">{BRAND.privacyEmail}</a>{" "}
          and we'll respond within one business day.
        </p>
      </article>
    </PublicShell>
  );
}

function Section({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof ShieldCheck;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="card p-(--s6) mb-(--s6)">
      <div className="flex items-center gap-3 mb-(--s4)">
        <div className="w-9 h-9 rounded-(--r-md) flex items-center justify-center text-(--ed-accent) bg-(--paper-2) border border-(--rule)">
          <Icon size={16} />
        </div>
        <h2 className="text-(length:--step-2)">{title}</h2>
      </div>
      <div className="space-y-(--s4) [&>ul]:pl-5 [&>ul]:list-disc [&>ul>li]:mb-2">
        {children}
      </div>
    </section>
  );
}
