import { useId, type ReactNode } from "react";
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { cn } from "@/lib/utils";

const copy = roadmapCopy.panel;

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <div className="rulehead">
        <h3>{title}</h3>
      </div>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

/** A failed load or section (DS3): the message as .alert-drift, with its own Try again. */
export function Failed({ message = copy.sectionFailed, onRetry }: { message?: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="alert-drift">{message}</p>
      <button type="button" className="btn btn-line btn-sm" onClick={onRetry}>{copy.retry}</button>
    </div>
  );
}

export function Placeholder({ className }: { className: string }) {
  return <span data-placeholder aria-hidden className={cn("block rounded-(--r-sm) bg-(--paper-2)", className)} />;
}

export function ReadOnlyField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span className="label">{label}</span>
      <span className="text-(--ink-1)">{children}</span>
    </div>
  );
}

/** A labelled Radix Select: Escape closes the list first, the panel only after (DS15). */
export function SelectField({ label, value, onValueChange, children, className, triggerClassName }: {
  label: string;
  value: string;
  onValueChange: (v: string) => void;
  children: ReactNode;
  className?: string;
  triggerClassName?: string;
}) {
  const id = useId();
  return (
    <div className={className ?? "field"}>
      <label className="label" htmlFor={id}>{label}</label>
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger id={id} className={cn("h-auto min-h-9 whitespace-normal text-left", triggerClassName)}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>{children}</SelectContent>
      </Select>
    </div>
  );
}

/** Field error under its input (DS5): the input carries aria-invalid and aria-describedby. */
export function FieldError({ id, message }: { id: string; message?: string | null }) {
  if (!message) return null;
  return <p id={id} className="text-(length:--step-0) text-(--drift)">{message}</p>;
}
