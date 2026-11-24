import { InitiativeRailKr } from "./InitiativeRailKr";
import { InitiativeRailLinkedWork } from "./InitiativeRailLinkedWork";
import { InitiativeRailPeople } from "./InitiativeRailPeople";
import { InitiativeRailSettings } from "./InitiativeRailSettings";

interface Props {
  workspaceId: string;
  initiativeId: string;
  onOpenAssigneePicker?: () => void;
}

export function InitiativeRail({ workspaceId, initiativeId, onOpenAssigneePicker }: Props) {
  return (
    <aside
      data-testid="initiative-rail"
      className="col-span-12 lg:col-span-3 space-y-4 lg:sticky lg:top-20"
    >
      <InitiativeRailKr workspaceId={workspaceId} initiativeId={initiativeId} />
      <InitiativeRailLinkedWork workspaceId={workspaceId} initiativeId={initiativeId} />
      <InitiativeRailPeople
        workspaceId={workspaceId}
        initiativeId={initiativeId}
        onOpenAssigneePicker={onOpenAssigneePicker}
      />
      <InitiativeRailSettings workspaceId={workspaceId} initiativeId={initiativeId} />
    </aside>
  );
}
