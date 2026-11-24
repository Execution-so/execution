import * as React from "react";
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { format } from "date-fns";
import { DayButton, DayPicker, MonthCaption, getDefaultClassNames } from "react-day-picker";

import { cn } from "@/lib/utils";

// The date picker on the editorial kit (DESIGN.md 0.5): serif month, mono
// year, kit icon buttons for the arrows, mono eyebrow weekdays over a
// hairline, 36px cells, an ink-filled selected day and an accent dot under
// today. Every cell reads one CSS variable, `--cell-size`, through the
// Tailwind 4 `size-(--cell-size)` form; the shadcn `h-[--cell-size]` form is
// Tailwind 3 syntax and compiles to nothing under Tailwind 4, which is how
// the cells collapsed to 19px.

function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  components,
  ...props
}: React.ComponentProps<typeof DayPicker>) {
  const d = getDefaultClassNames();

  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={cn("group/calendar w-fit bg-(--surface) p-(--s4) [--cell-size:2.25rem]", className)}
      classNames={{
        root: cn("w-fit", d.root),
        months: cn("relative flex flex-col gap-4 md:flex-row", d.months),
        month: cn("flex w-full flex-col gap-3", d.month),
        nav: cn("absolute top-0 right-0 flex items-center gap-1", d.nav),
        button_previous: cn("iconbtn disabled:cursor-not-allowed disabled:opacity-55", d.button_previous),
        button_next: cn("iconbtn disabled:cursor-not-allowed disabled:opacity-55", d.button_next),
        month_caption: cn("flex min-h-7 items-center pr-16 [@media(pointer:coarse)]:min-h-11", d.month_caption),
        caption_label: d.caption_label,
        table: "w-full border-collapse",
        weekdays: cn("flex border-b border-(--rule) pb-1", d.weekdays),
        weekday: cn("eyebrow flex size-(--cell-size) items-center justify-center", d.weekday),
        week: cn("mt-1 flex w-full", d.week),
        day: cn("group/day relative size-(--cell-size) p-0 text-center select-none", d.day),
        range_start: cn("rounded-l-(--r-sm) bg-(--ed-accent-tint)", d.range_start),
        range_middle: cn("rounded-none bg-(--ed-accent-tint)", d.range_middle),
        range_end: cn("rounded-r-(--r-sm) bg-(--ed-accent-tint)", d.range_end),
        hidden: cn("invisible", d.hidden),
        ...classNames,
      }}
      components={{
        Root: ({ className, rootRef, ...rootProps }) => (
          <div data-slot="calendar" ref={rootRef} className={cn(className)} {...rootProps} />
        ),
        MonthCaption: CalendarMonthCaption,
        Chevron: ({ className, orientation, size: _size, disabled: _disabled, ...chevronProps }) => {
          const Icon = orientation === "left" ? ChevronLeftIcon : orientation === "right" ? ChevronRightIcon : ChevronDownIcon;
          return <Icon className={cn("size-4", className)} {...chevronProps} />;
        },
        DayButton: CalendarDayButton,
        ...components,
      }}
      {...props}
    />
  );
}

function CalendarMonthCaption({
  calendarMonth,
  displayIndex: _displayIndex,
  children: _children,
  ...props
}: React.ComponentProps<typeof MonthCaption>) {
  return (
    <div {...props}>
      <span className="flex items-baseline gap-2">
        <span className="display text-(length:--step-2)">{format(calendarMonth.date, "LLLL")}</span>
        <span className="mono text-(length:--step--1) text-(--ink-3)">{format(calendarMonth.date, "y")}</span>
      </span>
    </div>
  );
}

function CalendarDayButton({ className, day, modifiers, ...props }: React.ComponentProps<typeof DayButton>) {
  const ref = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (modifiers.focused) ref.current?.focus();
  }, [modifiers.focused]);

  const selectedSingle = modifiers.selected && !modifiers.range_start && !modifiers.range_end && !modifiers.range_middle;
  const filled = selectedSingle || modifiers.range_start || modifiers.range_end;
  const tone = filled
    ? "bg-(--ink-1) text-(--ink-on) hover:bg-(--ink-0)"
    : modifiers.range_middle
      ? "rounded-none text-(--ink-1)"
      : modifiers.today
        ? "font-medium text-(--ed-accent) hover:bg-(--hover-paper)"
        : modifiers.outside
          ? "text-(--ink-3) hover:bg-(--hover-paper)"
          : "text-(--ink-1) hover:bg-(--hover-paper)";

  return (
    <button
      ref={ref}
      type="button"
      data-day={day.date.toLocaleDateString()}
      data-selected-single={selectedSingle}
      data-range-start={modifiers.range_start}
      data-range-end={modifiers.range_end}
      data-range-middle={modifiers.range_middle}
      data-today={modifiers.today}
      data-outside={modifiers.outside}
      className={cn(
        "relative flex size-(--cell-size) cursor-pointer items-center justify-center rounded-(--r-sm) text-(length:--step--1) tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-55",
        tone,
        modifiers.today && "after:absolute after:bottom-1 after:left-1/2 after:size-1 after:-translate-x-1/2 after:rounded-full after:bg-(--ed-accent) after:content-['']",
        className,
      )}
      {...props}
    />
  );
}

export { Calendar, CalendarDayButton };
