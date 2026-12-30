import { Field } from "@/components/tasks/Field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export function TaskSelect({ label, value, options, onChange, className }: {
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <Field label={label} className={cn("field min-w-0 max-w-full", className)}>
      {(id) => (
        <Select value={value} onValueChange={onChange} disabled={!options.length}>
          <SelectTrigger id={id} className="gap-2 text-left pointer-coarse:min-h-11 [&>span]:truncate [&>svg]:shrink-0">
            <SelectValue placeholder={label} />
          </SelectTrigger>
          <SelectContent className="max-w-(--radix-select-content-available-width)">
            {options.map((option) => (
              <SelectItem key={option.id} value={option.id} className="break-words">
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}
