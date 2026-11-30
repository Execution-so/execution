import { useId, type ReactNode } from "react";
import { X } from "lucide-react";
import { initiativeStatusEnum } from "@shared/schema";
import { ROADMAP_GROUP_BY, type RemovedFilterIds, type RoadmapConfig, type RoadmapGroupBy, type SavedRoadmap } from "@shared/roadmaps";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { STATUS_LABELS } from "@/components/roadmap/bar-styling";
import { effectiveStatuses } from "@/components/roadmap/board-columns";
import { withoutRemovedId } from "@/components/roadmap/roadmap-rows";
import { PANEL_TEXT, RoadmapSidePanel } from "@/components/roadmap/RoadmapSidePanel";
import type { AutosaveStatus } from "@/components/roadmap/use-roadmap-autosave";
import type { Initiative, RoadmapSwimLane } from "@/hooks/use-api";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { cn } from "@/lib/utils";

const copy = roadmapCopy.configure;

type Filters = RoadmapConfig["filters"];
type FilterKey = keyof Filters;
type Option = { id: string; name: string };
const FILTER_KEYS: FilterKey[] = ["statuses", "teamIds", "ownerIds", "planIds"];
const STATUS_OPTIONS: Option[] = initiativeStatusEnum.enumValues.map((s) => ({ id: s, name: STATUS_LABELS[s] }));
const ZOOMS = ["week", "month", "quarter", "year"] as const;

export type RoadmapConfigurePanelProps = {
  open: boolean;
  onClose: () => void;
  config: RoadmapConfig;
  /** The autosave hook's setConfig: every control sends a whole config (R8). */
  onChange: (next: RoadmapConfig) => void;
  status: AutosaveStatus;
  onRetry: () => void;
  canEdit: boolean;
  teams: Option[];
  members: { userId: string; fullName: string | null; email: string }[];
  /** usePlans: only the plans this member can see. */
  plans: Option[];
  /** The roadmap-data the page shows: its plans and owners are options too. */
  lanes: RoadmapSwimLane[];
  undated: Initiative[];
  removed: RemovedFilterIds;
  /** A board has no rows, zoom or inactive rule, and its status filter has a default. */
  viewType: SavedRoadmap["viewType"];
};

/**
 * The context list plus every id the roadmap shows. Without the extras, "All
 * minus one" would also drop plans this editor cannot see and owners who left.
 */
function withShown(list: Option[], shown: [string, string][]): Option[] {
  const seen = new Set(list.map((o) => o.id));
  const extra: Option[] = [];
  for (const [id, name] of shown) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    extra.push({ id, name });
  }
  return extra.length > 0 ? [...list, ...extra] : list;
}

/**
 * Toggle one id. From All (no sub-key) that keeps every other option. Saved
 * filters fail closed, so the UI never writes []: unchecking the last box
 * removes the sub-key, back to All, and the trigger says so.
 */
function toggleFilterId(filters: Filters, key: FilterKey, id: string, options: Option[]): Filters {
  const current: string[] = filters[key] ?? options.map((o) => o.id);
  const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
  const { [key]: _dropped, ...rest } = filters;
  return next.some((x) => options.some((o) => o.id === x)) ? ({ ...rest, [key]: next } as Filters) : rest;
}

function Section({ title, id, htmlFor, children }: { title: string; id?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <section>
      <div className="rulehead">
        <h3 id={id}>{htmlFor ? <label htmlFor={htmlFor}>{title}</label> : title}</h3>
      </div>
      {children}
    </section>
  );
}

function Seg<T extends string>({ labelledBy, value, options, onPick }: {
  labelledBy: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onPick: (v: T) => void;
}) {
  return (
    <div className="seg" role="group" aria-labelledby={labelledBy}>
      {options.map(([v, label]) => (
        <button key={v} type="button" className={cn(value === v && "sel")} aria-pressed={value === v} onClick={() => onPick(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

function SwitchRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 md:min-h-9">
      <label htmlFor={id} className="text-(--ink-2)">{label}</label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function FilterField({ k, options, config, onChange, removed, canEdit, viewType }: {
  k: FilterKey;
  options: Option[];
  config: RoadmapConfig;
  onChange: (next: RoadmapConfig) => void;
  removed: RemovedFilterIds;
  canEdit: boolean;
  viewType: SavedRoadmap["viewType"];
}) {
  const labelId = useId();
  const triggerId = useId();
  // On a board an absent status list still hides finished work, so show what the board shows (design review D5).
  const list: string[] | undefined =
    k === "statuses" && viewType !== "timeline" ? effectiveStatuses(viewType, config.filters.statuses) : config.filters[k];
  const shown = list?.filter((id) => options.some((o) => o.id === id)).length ?? 0;
  const chips = k === "statuses" ? [] : removed[k].filter((id) => list?.includes(id));
  return (
    <div className="field">
      <label className="label" id={labelId} htmlFor={triggerId}>{copy.filters[k]}</label>
      <Popover>
        <PopoverTrigger id={triggerId} aria-labelledby={`${labelId} ${triggerId}-n`} className="btn btn-line btn-sm justify-start">
          <span id={`${triggerId}-n`}>{list === undefined ? copy.all : copy.count(shown, options.length)}</span>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-2">
          <ul aria-labelledby={labelId}>
            {options.map((o) => {
              const id = `${triggerId}-${o.id}`;
              return (
                <li key={o.id} className="flex min-h-11 items-center gap-2 px-1 md:min-h-8">
                  <Checkbox
                    id={id}
                    checked={list === undefined || list.includes(o.id)}
                    disabled={!canEdit}
                    onCheckedChange={() => onChange({ ...config, filters: toggleFilterId({ ...config.filters, [k]: list }, k, o.id, options) })}
                  />
                  <label htmlFor={id} className="text-(--ink-2)">{o.name}</label>
                </li>
              );
            })}
          </ul>
        </PopoverContent>
      </Popover>
      {chips.length > 0 && k !== "statuses" && (
        <div className="flex flex-wrap gap-2">
          {chips.map((id) => (
            <span key={id} data-testid="configure-removed-chip" className="chip">
              {roadmapCopy.scope.removed[k]}
              {canEdit && (
                <button
                  type="button"
                  className="-my-3 -mr-3 inline-flex min-h-11 min-w-11 items-center justify-center"
                  aria-label={roadmapCopy.scope.removeChip(roadmapCopy.scope.removed[k])}
                  onClick={() => onChange(withoutRemovedId(config, k, id))}
                >
                  <X size={12} aria-hidden />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function PanelBody({ config, onChange, status, onRetry, canEdit, teams, members, plans, lanes, undated, removed, viewType }: RoadmapConfigurePanelProps) {
  const timeline = viewType === "timeline";
  const set = (patch: Partial<RoadmapConfig>) => onChange({ ...config, ...patch });
  const groupId = useId();
  const colourId = useId();
  const zoomId = useId();
  const options: Record<FilterKey, Option[]> = {
    statuses: STATUS_OPTIONS,
    teamIds: teams,
    ownerIds: withShown(
      members.map((m) => ({ id: m.userId, name: m.fullName ?? m.email })),
      [...lanes.flatMap((l) => l.initiatives), ...undated].map((i) => [i.ownerId, i.ownerName ?? roadmapCopy.rows.unknownOwner]),
    ),
    planIds: withShown(plans, lanes.map((l) => [l.planId, l.planName])),
  };
  return (
    <>
      {!canEdit && <p className={`mt-2 ${PANEL_TEXT}`}>{copy.viewer}</p>}
      {timeline && (
        <fieldset disabled={!canEdit} className="min-w-0">
          <Section title={copy.sections.groupBy} htmlFor={groupId}>
            <select
              id={groupId}
              className="input w-full"
              value={config.groupBy}
              onChange={(e) => set({ groupBy: e.target.value as RoadmapGroupBy })}
            >
              {ROADMAP_GROUP_BY.map((g) => (
                <option key={g} value={g}>{copy.groupBy[g]}</option>
              ))}
            </select>
          </Section>
        </fieldset>
      )}
      {/* Outside the fieldset so a viewer can open the lists and see what is ticked; FilterField disables the boxes. */}
      <Section title={copy.sections.filters}>
        <div className="flex flex-col gap-3">
          {FILTER_KEYS.map((k) => (
            <FilterField key={k} k={k} options={options[k]} config={config} onChange={onChange} removed={removed} canEdit={canEdit} viewType={viewType} />
          ))}
        </div>
      </Section>
      <fieldset disabled={!canEdit} className="min-w-0">
        <Section title={copy.sections.card}>
          <SwitchRow label={copy.card.owner} checked={config.card.owner} onChange={(owner) => set({ card: { ...config.card, owner } })} />
          <SwitchRow label={copy.card.progress} checked={config.card.progress} onChange={(progress) => set({ card: { ...config.card, progress } })} />
        </Section>
        <Section title={copy.sections.colorBy} id={colourId}>
          <Seg
            labelledBy={colourId}
            value={config.colorBy}
            options={[["status", copy.colorBy.status], ["team", copy.colorBy.team]] as const}
            onPick={(colorBy) => set({ colorBy })}
          />
        </Section>
        {timeline && (
          <>
            <Section title={copy.sections.zoom} id={zoomId}>
              <Seg labelledBy={zoomId} value={config.zoom} options={ZOOMS.map((z) => [z, roadmapCopy.views[z]] as const)} onPick={(zoom) => set({ zoom })} />
            </Section>
            <Section title={copy.sections.inactive}>
              <SwitchRow label={copy.inactive} checked={config.showInactiveLanes} onChange={(showInactiveLanes) => set({ showInactiveLanes })} />
            </Section>
          </>
        )}
      </fieldset>
      <div className={`mt-6 flex min-h-9 items-center gap-2 ${PANEL_TEXT}`}>
        {status === "saving" && <span>{copy.saving}</span>}
        <p aria-live="polite">
          {status === "saved" ? copy.saved : status === "error" ? <span className="alert-drift">{copy.notSaved}</span> : ""}
        </p>
        {status === "error" && (
          <button type="button" className="btn btn-line btn-sm" onClick={onRetry}>{copy.retry}</button>
        )}
      </div>
    </>
  );
}

/** Saved roadmaps D14 and DS14: the shared side panel shell, an aside at 1200px and wider, a sheet below. */
export function RoadmapConfigurePanel(props: RoadmapConfigurePanelProps) {
  return (
    <RoadmapSidePanel open={props.open} onClose={props.onClose} heading={copy.heading} intro={copy.intro}>
      <PanelBody {...props} />
    </RoadmapSidePanel>
  );
}

/** A failed save is never silent: shown by the Configure button while the panel is closed. */
export function RoadmapSaveError({ status, onRetry }: { status: AutosaveStatus; onRetry: () => void }) {
  if (status !== "error") return null;
  return (
    <span data-testid="roadmap-save-error" role="status" className="caption inline-flex items-center gap-2">
      {copy.notSaved}
      <button type="button" className="btn btn-line btn-sm" onClick={onRetry}>{copy.retry}</button>
    </span>
  );
}
