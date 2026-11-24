import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { AssigneeSummary } from "@/hooks/use-api";

interface AssigneeAvatarStackProps {
  assignees: AssigneeSummary[];
  size?: "xs" | "sm" | "md";
  max?: number;
  className?: string;
}

const SIZE_CLASSES: Record<"xs" | "sm" | "md", string> = {
  xs: "h-5 w-5 text-[10px]",
  sm: "h-6 w-6 text-xs",
  md: "h-7 w-7 text-sm",
};

export function AssigneeAvatarStack({
  assignees,
  size = "sm",
  max = 3,
  className,
}: AssigneeAvatarStackProps) {
  if (assignees.length === 0) return null;
  const visible = assignees.slice(0, max);
  const overflow = assignees.length - max;
  const tooltipText = assignees.map((a) => a.fullName).join(", ");
  const sizeClass = SIZE_CLASSES[size];

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <div
            className={cn("flex items-center -space-x-1.5", className)}
          >
            {visible.map((a) => (
              <Avatar
                key={a.userId}
                className={cn(sizeClass, "ring-2 ring-background")}
              >
                {a.avatarUrl && <AvatarImage src={a.avatarUrl} alt={a.fullName} />}
                <AvatarFallback>
                  {a.fullName?.[0]?.toUpperCase() || "?"}
                </AvatarFallback>
              </Avatar>
            ))}
            {overflow > 0 && (
              <div
                className={cn(
                  sizeClass,
                  "rounded-full bg-muted flex items-center justify-center font-medium ring-2 ring-background"
                )}
              >
                +{overflow}
              </div>
            )}
          </div>
        </TooltipTrigger>
        <TooltipContent>
          <p className="text-xs">{tooltipText}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
