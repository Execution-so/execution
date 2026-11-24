import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BrandMark } from "@/components/public/BrandMark";
import { commitMappingsCopy } from "@/lib/copy/commitMappings";
import { BRAND, BRAND_DOMAIN } from "@shared/brand";
import type { SharedReport as Report, SharedReportPullRequest } from "@shared/shared-report";

/**
 * /shared-report#<token>: what a share link opens. Pull requests by Key
 * Result as they stood when the link was made, read with no sign in.
 * Spec: docs/superpowers/specs/2026-11-11-the-bridge.md
 *
 * The token is the part of the address after "#", which a browser keeps to
 * itself, and it goes to the server in a request body. Analytics and error
 * reporting do not start on this page (lib/private-pages.ts, App.tsx).
 */

const copy = commitMappingsCopy.sharedReport;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

const STATUS_STAMP: Record<string, string> = {
  on_track: "stamp-steady",
  achieved: "stamp-steady",
  at_risk: "stamp-caution",
  behind: "stamp-drift",
};

/** Null: the link opens nothing. The server gives no reason, so neither does the page. */
async function readReport(token: string): Promise<Report | null> {
  const res = await fetch("/api/shared-reports/read", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()).data;
}

export default function SharedReport() {
  const [token] = useState(() => window.location.hash.slice(1));
  const report = useQuery({
    queryKey: ["shared-report", token],
    queryFn: () => readReport(token),
    enabled: token !== "",
    retry: false,
    staleTime: 60 * 1000,
  });

  // A private page behind a secret: search engines are asked to stay out.
  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex, nofollow";
    document.head.appendChild(robots);
    return () => robots.remove();
  }, []);

  const data = report.data;
  const gone = token === "" || data === null;

  return (
    <div className="min-h-dvh bg-(--paper) flex flex-col">
      <header className="topbar">
        <BrandMark withWordmark />
        <span className="stamp stamp-quiet ml-auto">{copy.eyebrow}</span>
      </header>

      <main className="flex-1">
        <div className="content max-w-(--wide) mx-auto px-6 py-8">
          {report.isLoading && <p className="caption">{copy.loading}</p>}

          {report.isError && (
            <div className="alert-drift" role="alert">
              {copy.failed}
            </div>
          )}

          {gone && (
            <>
              <h1 className="display" style={{ fontSize: "var(--step-4)" }}>
                {copy.gone.title}
              </h1>
              <p className="mt-3 text-(--ink-2) max-w-(--measure)">{copy.gone.text}</p>
            </>
          )}

          {data && <ReportBody report={data} />}
        </div>
      </main>
    </div>
  );
}

function ReportBody({ report }: { report: Report }) {
  const linked = report.keyResults.reduce((sum, kr) => sum + kr.pullRequests.length, 0);
  const shown = linked + report.unlinked.length;
  const quiet = report.keyResults.filter((kr) => kr.pullRequests.length === 0).length;

  return (
    <>
      <p className="eyebrow">{copy.eyebrow}</p>
      <h1 className="display mt-2" style={{ fontSize: "var(--step-4)" }}>
        {copy.title(report.workspaceName)}
      </h1>
      <p className="mt-3 text-(--ink-2) max-w-(--measure)">
        {copy.shared(report.sharedBy, day(report.createdAt), report.windowDays)}
      </p>

      <p className="mt-5 max-w-(--measure)" data-testid="shared-report-summary">
        {copy.summary(linked, shown)}
        {shown > 0 && quiet > 0 && ` ${copy.quiet(quiet)}`}
        {report.total > shown && ` ${copy.newest(shown, report.total)}`}
      </p>

      {report.keyResults.map((kr, i) => (
        <section key={i} aria-label={kr.title} className="mt-6" data-testid="shared-report-key-result">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2>{kr.title}</h2>
            <span className={`stamp ${STATUS_STAMP[kr.status] ?? "stamp-quiet"}`}>
              {copy.status[kr.status as keyof typeof copy.status] ?? copy.status.not_started}
            </span>
            <span className="caption">{`${kr.planName} · ${kr.pullRequests.length}`}</span>
          </div>
          {kr.pullRequests.length > 0 ? (
            <PullRequests items={kr.pullRequests} />
          ) : (
            <p className="caption mt-2">{copy.noPullRequests}</p>
          )}
        </section>
      ))}

      {report.unlinked.length > 0 && (
        <section aria-label={copy.none} className="mt-6" data-testid="shared-report-unlinked">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2>{copy.none}</h2>
            <span className="caption">{`${copy.noneHint} · ${report.unlinked.length}`}</span>
          </div>
          <PullRequests items={report.unlinked} />
        </section>
      )}

      <p className="caption mt-8">
        {copy.expires(day(report.expiresAt))} {copy.madeWith}{" "}
        <a href={BRAND.url} rel="noreferrer">
          {BRAND_DOMAIN}
        </a>
        .
      </p>
    </>
  );
}

// No link to GitHub: the reader may have no access to the repository, and
// the report says what it is without one.
function PullRequests({ items }: { items: SharedReportPullRequest[] }) {
  return (
    <ul className="card mt-2 overflow-hidden">
      {items.map((pr) => (
        <li key={`${pr.repo}#${pr.number}`} className="row first:border-t-0" data-testid="shared-report-pull-request">
          <div className="min-w-0 flex-1">
            <span className={`stamp ${pr.state === "merged" ? "stamp-steady" : "stamp-quiet"}`}>
              {copy.state[pr.state]}
            </span>
            <div className="mt-2 break-words">{pr.title}</div>
            <div className="caption mt-1 break-words">{`${pr.repo} #${pr.number}`}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}
