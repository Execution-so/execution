import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { RoadmapConfig } from "@shared/roadmaps";
import { useAuth } from "@/context/AuthContext";
import { patchRoadmapConfig, putRoadmapView } from "@/hooks/use-roadmaps";

export type AutosaveStatus = "idle" | "saving" | "saved" | "error";

const DEBOUNCE_MS = 600;

type Change = { seq: number; ws: string; id: string; config: RoadmapConfig; revision: number };

/**
 * The one save path for a roadmap's config (eng review R8, R9). Every control
 * calls setConfig with a whole config; the change shows at once and is sent
 * 600 ms after the last one. One PATCH is in flight at a time: a change made
 * meanwhile waits as the single latest pending config. Each change has a
 * sequence number, and only the answer for the newest one writes the cache, so
 * a slow older answer never puts old settings back on screen.
 */
export function useRoadmapAutosave(roadmapId: string, saved: RoadmapConfig, revision = 0) {
  const [conflict, setConflict] = useState(false);
  const { currentWorkspace } = useAuth();
  const qc = useQueryClient();
  const [local, setLocal] = useState<{ id: string; config: RoadmapConfig } | null>(null);
  const [status, setStatus] = useState<AutosaveStatus>("idle");
  // Timers and answers read these, never a render's closure (pitfall 20).
  const s = useRef({
    seq: 0,
    latest: null as Change | null,
    pending: null as Change | null,
    timer: null as ReturnType<typeof setTimeout> | null,
    inFlight: false,
    ws: "",
    id: "",
  }).current;
  s.ws = currentWorkspace?.id ?? "";
  s.id = roadmapId;

  function send() {
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    const change = s.pending;
    if (s.inFlight || !change) return;
    s.pending = null;
    s.inFlight = true;
    patchRoadmapConfig(change.ws, change.id, change.config, change.revision)
      .then(
        (view) => {
          if (s.pending?.id === change.id && s.pending.ws === change.ws) s.pending.revision = view.revision ?? 0;
          if (change.seq !== s.seq) return;
          setConflict(false);
          void putRoadmapView(qc, change.ws, view);
          setLocal(null);
          setStatus("saved");
        },
        (error: Error) => {
          if (change.seq === s.seq) {
            setConflict(error.message.startsWith("409"));
            setStatus("error");
          }
        },
      )
      .finally(() => {
        s.inFlight = false;
        send();
      });
  }

  function setConfig(next: RoadmapConfig, baseRevision = revision) {
    const change = { seq: ++s.seq, ws: s.ws, id: s.id, config: next, revision: local && s.latest?.id === s.id ? s.latest.revision : baseRevision };
    s.latest = change;
    s.pending = change;
    setLocal({ id: change.id, config: next });
    setStatus("saving");
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(send, DEBOUNCE_MS);
  }

  function discardConflict() {
    if (!conflict) return;
    s.latest = null;
    setLocal(null);
    setConflict(false);
    setStatus("idle");
  }

  function retry() {
    if (!s.latest) return;
    s.pending = s.latest;
    setStatus("saving");
    send();
  }

  // Leaving the page sends a change still waiting on the debounce.
  useEffect(
    () => () => {
      if (s.timer) send();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const config = local && local.id === roadmapId ? local.config : saved;
  return { config, setConfig, status, retry, conflict, discardConflict };
}
