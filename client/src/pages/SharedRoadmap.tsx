import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { BrandMark } from "@/components/public/BrandMark";
import { SharedRoadmapTimeline, Swatch, fillOf, teamColorOf } from "@/components/roadmap/SharedRoadmapTimeline";
import { SharedRoadmapBoard, boardHeadline } from "@/components/roadmap/SharedRoadmapBoard";
import { STATUS_LABELS } from "@/components/roadmap/bar-styling";
import { parseDateOnly } from "@/lib/date-only";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { BRAND, BRAND_DOMAIN } from "@shared/brand";
import type { PublicRoadmap, PublicRoadmapInitiative } from "@shared/shared-roadmap";

/**
 * /shared-roadmap#<token>: what a roadmap share link opens, read with no sign
 * in. Live: every open reads the roadmap as it is now, so nothing is cached.
 * The token is the part after "#", which a browser keeps to itself; it goes to
 * the server in a request body. Analytics stay off here (lib/private-pages.ts).
 */

const copy = roadmapCopy.shared;

/** Null: the link opens nothing. The server gives no reason, so neither does the page. */
async function readRoadmap(token: string): Promise<PublicRoadmap | null> {
  const res = await fetch("/api/shared-roadmaps/read", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()).data;
}

const readToken = () => window.location.hash.slice(1);

export default function SharedRoadmap() {
  const [token, setToken] = useState(readToken);
  useEffect(() => {
    const onChange = () => setToken(readToken());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  const roadmap = useQuery({
    queryKey: ["shared-roadmap", token],
    queryFn: () => readRoadmap(token),
    enabled: token !== "",
    retry: false,
    staleTime: 0,
    gcTime: 0,
    // Each read counts against the public limiter (60 per 15 minutes): a reader
    // switching tabs must not spend it.
    refetchOnWindowFocus: false,
  });

  // A private page behind a secret: search engines are asked to stay out.
  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex, nofollow";
    document.head.appendChild(robots);
    return () => robots.remove();
  }, []);

  const data = roadmap.data;
  const gone = token === "" || data === null;
  useEffect(() => {
    if (!data) return;
    const before = document.title;
    document.title = `${data.name} | ${BRAND.name}`;
    return () => {
      document.title = before;
    };
  }, [data]);

  return (
    <div className="min-h-dvh bg-(--paper) flex flex-col">
      <header className="topbar">
        <BrandMark withWordmark />
        <span className="stamp stamp-quiet ml-auto">{copy.readOnly}</span>
      </header>

      <main className="flex-1">
        <div className="content max-w-(--wide) mx-auto px-6 py-8">
          {token !== "" && (roadmap.isLoading || (roadmap.isFetching && roadmap.data === undefined)) && <p className="caption">{copy.loading}</p>}

          {roadmap.isError && !roadmap.isFetching && (
            <div className="alert-drift flex flex-wrap items-center gap-3" role="alert">
              <span>{copy.failed}</span>
              <button type="button" className="btn btn-line btn-sm" onClick={() => roadmap.refetch()}>
                {copy.retry}
              </button>
            </div>
          )}

          {gone && !roadmap.isLoading && (
            <>
              <h1 className="display" style={{ fontSize: "var(--step-4)" }}>
                {copy.gone.title}
              </h1>
              <p className="mt-3 text-(--ink-2) max-w-(--measure)">{copy.gone.text}</p>
            </>
          )}

          {data && <Body data={data} />}

          {data && (
            <p className="caption mt-8">
              {copy.madeWith}{" "}
              <a href={BRAND.url} rel="noreferrer">
                {BRAND_DOMAIN}
              </a>
              .
            </p>
          )}
        </div>
      </main>
    </div>
  );
}

const month = (iso: string) => format(parseDateOnly(iso), "MMM yyyy");

function Body({ data }: { data: PublicRoadmap }) {
  const title = (
    <>
      {data.workspaceName && <p className="eyebrow">{data.workspaceName}</p>}
      <h1 className="display mt-2" style={{ fontSize: "var(--step-4)" }}>
        {data.name}
      </h1>
    </>
  );
  if (data.status === "unavailable") {
    return (
      <>
        {title}
        <p className="mt-3 text-(--ink-2) max-w-(--measure)">{copy.unavailable}</p>
      </>
    );
  }

  const initiatives: PublicRoadmapInitiative[] = data.viewType === "timeline" ? data.rows.flatMap((r) => r.initiatives) : data.cards;
  if (initiatives.length === 0) {
    return (
      <>
        {title}
        <p className="mt-3 text-(--ink-2) max-w-(--measure)">{copy.empty}</p>
      </>
    );
  }

  const starts = initiatives.map((i) => i.startDate).filter(Boolean).sort();
  const ends = initiatives.map((i) => i.endDate).filter(Boolean).sort();
  const line =
    data.viewType !== "timeline"
      ? boardHeadline(data)
      : starts.length > 0 && ends.length > 0
        ? copy.count(initiatives.length, month(starts[0]), month(ends[ends.length - 1]))
        : copy.count(initiatives.length, format(new Date(), "MMM yyyy"), format(new Date(), "MMM yyyy"));

  // Status words as they appear on bars; team names when colouring by team.
  const key =
    data.colorBy === "team"
      ? data.teams.map((t) => ({ label: t.name, fill: teamColorOf(t) }))
      : Array.from(new Set(initiatives.map((i) => i.status))).map((s) => ({ label: STATUS_LABELS[s] ?? s, fill: fillOf({ status: s, team: null }, "status", []) }));

  return (
    <>
      {title}
      <p className="mt-3 text-(--ink-2) max-w-(--measure)">{line}</p>
      <ul className="m-0 mt-4 flex list-none flex-wrap gap-x-4 gap-y-1 p-0" aria-label={roadmapCopy.scope.legend}>
        {key.map((k) => (
          <li key={k.label} className="caption flex items-center gap-2">
            <Swatch fill={k.fill} />
            {k.label}
          </li>
        ))}
      </ul>
      <div className="mt-6">{data.viewType === "timeline" ? <SharedRoadmapTimeline data={data} /> : <SharedRoadmapBoard data={data} />}</div>
    </>
  );
}
