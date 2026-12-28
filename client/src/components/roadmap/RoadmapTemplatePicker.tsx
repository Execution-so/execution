/**
 * New roadmap: pick one of the templates, name it, create it. Arrow keys
 * only move the selection (a radiogroup); nothing is sent until Create.
 */
import { useAuth } from "@/context/AuthContext";
import { useRef, useState } from "react";
import { useLocation } from "wouter";
import { ROADMAP_NAME_MAX, ROADMAP_TEMPLATES } from "@shared/roadmaps";
import { useCreateRoadmap } from "@/hooks/use-roadmaps";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { roadmapCopy } from "@/lib/copy/roadmap";

const copy = roadmapCopy.picker;
// Bar colours are kit status tokens; the schematic is decoration, not data.
const BARS = [
  { left: "4%", width: "46%", color: "var(--steady)" },
  { left: "30%", width: "50%", color: "var(--ed-accent)" },
  { left: "12%", width: "36%", color: "var(--caution)" },
];
// Card blocks per column (design review D9): the two board sketches differ.
const BOARD_SKETCH: Partial<Record<(typeof ROADMAP_TEMPLATES)[number]["viewType"], number[]>> = {
  kanban: [2, 2, 2, 2],
  now_next_later: [3, 2, 1],
};

export function RoadmapTemplatePicker({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const create = useCreateRoadmap();
  // Closing mid-save would unmount the body and drop the navigation: the roadmap would exist with no sign of it.
  const change = (next: boolean) => (next || !create.isPending) && onOpenChange(next);
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto" aria-describedby={undefined}>
        <PickerBody create={create} onCancel={() => change(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PickerBody({ create, onCancel }: { create: ReturnType<typeof useCreateRoadmap>; onCancel: () => void }) {
  const [, setLocation] = useLocation();
  const [index, setIndex] = useState(0);
  const [typed, setTyped] = useState<string | null>(null); // null until the user edits the name
  const [failed, setFailed] = useState(false);
  const radios = useRef<Array<HTMLButtonElement | null>>([]);

  const single = useAuth().currentWorkspace?.maxTeams === 1;
  const templates = ROADMAP_TEMPLATES.filter(t=>!single||t.id!=="timeline_team");
  const tpl = templates[index] ?? templates[0];
  const text = roadmapCopy.templates[tpl.id];
  const name = typed ?? text.name;
  const trimmed = name.trim();
  const groupLabel = roadmapCopy.list.groupBy[tpl.groupBy];
  const sketch = BOARD_SKETCH[tpl.viewType];

  const move = (to: number) => {
    const next = (to + templates.length) % templates.length;
    setIndex(next);
    radios.current[next]?.focus();
  };

  const submit = () => {
    if (!trimmed || create.isPending) return;
    setFailed(false);
    create.mutate(
      { name: trimmed, viewType: tpl.viewType, config: { groupBy: tpl.groupBy } },
      { onSuccess: (saved) => setLocation(`/roadmap/${saved.id}`), onError: () => setFailed(true) },
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{copy.title}</DialogTitle>
      </DialogHeader>

      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <div className="label mb-2" id="tpl-label">{copy.section}</div>
          <div role="radiogroup" aria-labelledby="tpl-label" className="flex flex-col gap-2">
            {templates.map((t, i) => (
              <button
                key={t.id}
                ref={(el) => {
                  radios.current[i] = el;
                }}
                type="button"
                role="radio"
                aria-checked={i === index}
                tabIndex={i === index ? 0 : -1}
                className={`row min-h-11 w-full items-start px-3 py-2 text-left ${i === index ? "toolcard on" : ""}`}
                onClick={() => setIndex(i)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown" || e.key === "ArrowRight") move(index + 1);
                  else if (e.key === "ArrowUp" || e.key === "ArrowLeft") move(index - 1);
                  else return;
                  e.preventDefault();
                }}
              >
                {roadmapCopy.templates[t.id].name}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <div aria-hidden="true" data-testid="template-sketch" className="card p-3">
            {sketch ? (
              <div className="grid grid-flow-col auto-cols-fr gap-2">
                {sketch.map((cards, c) => (
                  <div key={c} data-sketch-column className="flex flex-col gap-1.5">
                    {Array.from({ length: cards }, (_, k) => (
                      <div key={k} data-sketch-card className="h-5 rounded-sm border border-(--rule) bg-(--paper-2)" />
                    ))}
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="flex items-center gap-2">
                    <span className="caption w-20 shrink-0 truncate">{`${groupLabel} ${n}`}</span>
                    <div className="relative h-3 flex-1 rounded-sm bg-(--hover-paper)">
                      <i
                        className="absolute inset-y-0 rounded-sm"
                        style={{ left: BARS[n - 1].left, width: BARS[n - 1].width, background: BARS[n - 1].color }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div>
            <h3 className="font-medium text-(--ink-1)">{text.name}</h3>
            <p className="caption mt-1">{text.oneLine}</p>
            <div className="label mt-3">{copy.goodFor}</div>
            <p className="caption mt-1">{text.goodFor}</p>
          </div>
          <div className="field">
            <label className="label" htmlFor="roadmap-name">{copy.nameLabel}</label>
            <input
              id="roadmap-name"
              className="input min-h-11"
              value={name}
              maxLength={ROADMAP_NAME_MAX}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
          </div>
          {failed && (
            <div className="alert-drift" role="alert">
              <p>{copy.failed}</p>
            </div>
          )}
        </div>
      </div>

      <DialogFooter className="gap-2">
        <button type="button" className="btn btn-line min-h-11" disabled={create.isPending} onClick={onCancel}>
          {copy.cancel}
        </button>
        <button
          type="button"
          className="btn btn-ink min-h-11"
          disabled={!trimmed || create.isPending}
          aria-busy={create.isPending}
          onClick={submit}
        >
          {copy.create}
        </button>
      </DialogFooter>
    </>
  );
}
