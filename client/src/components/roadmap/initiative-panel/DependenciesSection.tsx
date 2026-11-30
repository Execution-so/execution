import { useId, useState } from "react";
import { useInitiatives } from "@/hooks/use-api";
import { useInitiativeDependencies } from "@/hooks/use-initiative-dependencies";
import { InitiativePickerDialog } from "@/components/roadmap/InitiativePickerDialog";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { Failed, Placeholder, Section } from "./parts";

const copy = roadmapCopy.panel;

function Group({ label, titles }: { label: string; titles: string[] }) {
  const id = useId();
  if (titles.length === 0) return null;
  return (
    <div className="field">
      <h3 id={id} className="label">{label}</h3>
      <ul aria-labelledby={id} className="flex flex-col gap-1">
        {titles.map((t, n) => <li key={n} className="text-(--ink-1)">{t}</li>)}
      </ul>
    </div>
  );
}

/** DS12: what this waits on, what it blocks; the add button links a blocker as InitiativePickerDialog does. */
export function DependenciesSection({ workspaceId, initiativeId, canEdit }: { workspaceId: string; initiativeId: string; canEdit: boolean }) {
  const deps = useInitiativeDependencies(workspaceId);
  const { data: list } = useInitiatives(workspaceId);
  const [picking, setPicking] = useState(false);
  const title = (id: string) => list?.initiatives.find((i) => i.id === id)?.title ?? "";

  let body;
  if (deps.isError) body = <Failed onRetry={() => void deps.refetch()} />;
  else if (!deps.data) body = <Placeholder className="h-5 w-2/3" />;
  else {
    const waitsOn = deps.data.filter((d) => d.toInitiativeId === initiativeId).map((d) => title(d.fromInitiativeId));
    const blocks = deps.data.filter((d) => d.fromInitiativeId === initiativeId).map((d) => title(d.toInitiativeId));
    body =
      waitsOn.length + blocks.length === 0 ? (
        <p className="text-(length:--step-0) text-(--ink-2)">{canEdit ? copy.noDependencies : copy.noDependenciesReadOnly}</p>
      ) : (
        <>
          <Group label={copy.waitsOn} titles={waitsOn} />
          <Group label={copy.blocks} titles={blocks} />
        </>
      );
  }

  return (
    <Section title={copy.fields.dependencies}>
      {body}
      {canEdit && !deps.isError && (
        <div>
          <button type="button" className="btn btn-line btn-sm" onClick={() => setPicking(true)}>{copy.addDependency}</button>
          <InitiativePickerDialog open={picking} onOpenChange={setPicking} targetInitiativeId={initiativeId} workspaceId={workspaceId} />
        </div>
      )}
    </Section>
  );
}
