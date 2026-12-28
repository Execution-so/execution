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
          <div className="w-10 h-10 shrink-0 rounded-(--r-md) flex items-center justify-center text-(--steady) bg-(--steady-tint) border border-(--steady-rule)">
            <ShieldCheck size={20} />
          </div>
          <h1 className="display">GitHub privacy posture</h1>
        </div>
        <p className="mt-(--s5) mb-(--s8) text-(length:--step-1)">
          Last updated December 23, 2026. Learn what {BRAND.name} reads from GitHub, what Pace can use and how to stop access.
        </p>

        <Section icon={Github} title="What the GitHub App reads">
          <p>You choose which repositories the app can access. Depending on the features you use, {BRAND.name} reads the following information from those repositories.</p>
          <ul>
            <li>The list of connected repositories and their branch names.</li>
            <li>Commit IDs, messages, authors and timestamps.</li>
            <li>Pull request numbers, titles, authors, branches, review status and dates.</li>
            <li>Issue IDs, status, assignees and update times.</li>
            <li>Successful deployments and published releases when webhooks are enabled.</li>
          </ul>
        </Section>

        <Section icon={ShieldCheck} title="What the permissions mean">
          <p>The app uses read-only permissions. When you create a GitHub App through {BRAND.name}, it requests access to metadata, contents, pull requests, issues and deployments. Check the installation screen in GitHub for the permissions on your installation.</p>
          <p>The integration uses the contents permission for commit information. It doesn’t fetch your source files or use pull request descriptions, issue comments or review comments for matching. It can’t push code or change your issues.</p>
        </Section>

        <Section icon={Database} title="How we use the data">
          <p>We store activity records in your workspace so you can link pull requests to goals and check when work last shipped. On Cloud, Drift Radar also uses this activity to flag projects that may need attention.</p>
          <p>If you use AI matching, the configured model may receive repository and branch names, pull request titles or commit messages, record IDs and the names of relevant plans, Key Results or initiatives. Pace can also use relevant GitHub activity to answer your questions.</p>
          <p>We don’t use your workspace data to train AI models.</p>
        </Section>

        <Section icon={Trash2} title="How to stop access">
          <p>In GitHub, open the installed app’s settings. Remove individual repositories to limit access, or uninstall the app to stop access to all of them.</p>
          <p>Uninstalling stops new reads. Activity already recorded in your workspace remains there. For details about retention and deletion on Cloud, see our <a className="underline" href={`${BRAND.url}/privacy-policy`}>Privacy Policy</a>.</p>
        </Section>

        <p className="caption mt-(--s7)">
          Questions about GitHub data? Email{" "}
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
        <div className="w-9 h-9 shrink-0 rounded-(--r-md) flex items-center justify-center text-(--ed-accent) bg-(--paper-2) border border-(--rule)">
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
