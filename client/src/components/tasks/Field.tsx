import { useId, type ReactNode } from "react";

/** A visible .label tied to its control by id (a wrapping label would read the options too). */
export function Field({ label, children, className = "field" }: { label: string; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="label">
        {label}
      </label>
      {children(id)}
    </div>
  );
}
