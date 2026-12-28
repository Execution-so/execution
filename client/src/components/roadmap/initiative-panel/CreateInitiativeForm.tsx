import { Link } from "wouter";
import { useEffect, useId, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ChevronsUpDown } from "lucide-react";
import { initiativeStatusEnum } from "@shared/schema";
import { useAuth } from "@/context/AuthContext";
import { peopleOnly, useCreateInitiative, useWorkspaceKeyResults, useWorkspaceMembers } from "@/hooks/use-api";
import { useAssignableTeams } from "@/hooks/use-assignable-teams";
import { RoadmapSidePanel } from "@/components/roadmap/RoadmapSidePanel";
import { STATUS_LABELS } from "@/components/roadmap/bar-styling";
import { keyResultChoices, type CreatePrefill } from "@/components/roadmap/row-actions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SelectItem } from "@/components/ui/select";
import { toDateOnly } from "@/lib/date-only";
import { roadmapCopy } from "@/lib/copy/roadmap";
import { datesError, titleError } from "./checks";
import { Failed, FieldError, SelectField } from "./parts";

const copy = roadmapCopy.panel;
const F = copy.fields;
// The create route takes every status but cancelled.
const STATUSES = initiativeStatusEnum.enumValues.filter((s) => s !== "cancelled");

const schema = z
  .object({ title: z.string(), keyResultId: z.string(), endDate: z.string(), startDate: z.string(), ownerId: z.string(), teamId: z.string(), status: z.string() })
  .superRefine((v, ctx) => {
    const add = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    const t = titleError(v.title);
    if (t) add("title", t);
    if (!v.keyResultId) add("keyResultId", copy.keyResultRequired);
    const d = datesError(v.startDate, v.endDate);
    if (d) add(d.field === "start" ? "startDate" : "endDate", d.message);
  });
type Values = z.infer<typeof schema>;
/** DS2 field order: a blocked Create focuses the first invalid one. */
const ORDER = ["title", "keyResultId", "endDate", "startDate"] as const;

export type CreatedInitiative = { id: string; status: string; teamId: string; ownerId: string; planId: string | null };

/** Create mode of the roadmap's initiative panel (DS2, DS6, E5). */
export function CreateInitiativeForm({ open, workspaceId, teamId, prefill, rowTitle, onClose, onCreated, onDirtyChange }: {
  open: boolean;
  workspaceId: string;
  teamId: string | null;
  prefill: CreatePrefill;
  rowTitle: string;
  onClose: () => void;
  onCreated: (initiative: CreatedInitiative) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { user, activeTeamId } = useAuth();
  const createInitiative = useCreateInitiative(workspaceId);
  const teamKrs = useWorkspaceKeyResults(workspaceId, teamId);
  const allKrs = useWorkspaceKeyResults(workspaceId, null);
  // Roadmaps span teams: a row's Key Result, objective or plan can sit outside this team's list.
  // Then use the workspace's, so the Key Result shows by name and the row offers its own.
  const teamList = teamKrs.data?.keyResults;
  const outside = !!teamList && (prefill.keyResultId
    ? !teamList.some((k) => k.id === prefill.keyResultId)
    : !!(prefill.objectiveId || prefill.planId) && keyResultChoices(prefill, teamList).length === 0);
  const krs = outside ? allKrs : teamKrs;
  const members = useWorkspaceMembers(workspaceId);
  const { teams } = useAssignableTeams();
  const choices = keyResultChoices(prefill, krs.data?.keyResults ?? []);
  const plans = Array.from(new Set(choices.map((k) => k.planName)));

  // No team from the row or the page, or one this user cannot assign (the server would refuse it, F4):
  // the active team, else the first one the user can assign (as CreateInitiativeRow does).
  const assignableTeam = (wanted: string) =>
    teams.length === 0 || teams.some((t) => t.id === wanted) ? wanted : (teams.find((t) => t.id === activeTeamId)?.id ?? teams[0].id);

  const { register, control, handleSubmit, reset, resetField, getValues, setFocus, formState } = useForm<Values>({
    resolver: zodResolver(schema),
    shouldFocusError: false,
    defaultValues: {
      title: "",
      keyResultId: prefill.keyResultId ?? "",
      endDate: "",
      startDate: toDateOnly(new Date()),
      ownerId: prefill.ownerId ?? user?.id ?? "",
      // Known teams set it here: a reset after mount makes Radix Select report "" (a dirty, empty team).
      teamId: assignableTeam(prefill.teamId ?? teamId ?? ""),
      status: prefill.status && prefill.status !== "cancelled" ? prefill.status : "not_started",
    },
  });
  const { errors, isDirty, isSubmitting } = formState;
  // The message under Create: the server's reason for a refused POST (F4), else Try again.
  const [failed, setFailed] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [krOpen, setKrOpen] = useState(false);

  // Teams that load after mount: resetField moves the default, so the form stays untouched.
  useEffect(() => {
    const current = getValues("teamId");
    const next = assignableTeam(current);
    if (next !== current) resetField("teamId", { defaultValue: next });
  }, [teams, activeTeamId, getValues, resetField]); // eslint-disable-line react-hooks/exhaustive-deps

  // Runs after the shell's own heading focus, so Title wins (DS2).
  useEffect(() => setFocus("title"), [setFocus]);

  // Typed work: tell the page (it asks before a switch) and ask the browser before a reload (E5).
  const dirtyRef = useRef(onDirtyChange);
  dirtyRef.current = onDirtyChange;
  useEffect(() => {
    if (!isDirty) return;
    dirtyRef.current?.(true);
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => {
      window.removeEventListener("beforeunload", ask);
      dirtyRef.current?.(false);
    };
  }, [isDirty]);

  const requestClose = () => (isDirty ? setAsking(true) : onClose());
  const leave = () => {
    reset();
    setAsking(false);
    onClose();
  };

  const submit = handleSubmit(
    async (v) => {
      setFailed(null);
      try {
        const { initiative } = await createInitiative.mutateAsync({
          title: v.title.trim(),
          startDate: v.startDate,
          endDate: v.endDate,
          keyResultIds: [v.keyResultId],
          ownerId: v.ownerId || undefined,
          teamId: v.teamId || undefined,
          status: v.status,
        });
        reset();
        onCreated({ ...initiative, planId: choices.find((k) => k.id === v.keyResultId)?.planId ?? null });
      } catch (e) {
        // apiRequest throws "<status>: <server message>".
        const refused = /^4\d\d: ([\s\S]+)$/.exec(e instanceof Error ? e.message : "");
        setFailed(refused ? refused[1] : copy.failed);
      }
    },
    (errs) => {
      const first = ORDER.find((k) => errs[k]);
      if (first) setFocus(first);
    },
  );

  const formId = useId();
  const ids = { title: useId(), kr: useId(), krLabel: useId(), end: useId(), start: useId() };
  const invalid = (k: keyof Values, id: string) => ({
    "aria-invalid": errors[k] ? true : undefined,
    "aria-describedby": errors[k] ? `${id}-err` : undefined,
  });

  const footer = (
    <div className="flex flex-col gap-2">
      {failed && <p role="alert" className="alert-drift">{failed}</p>}
      <div className="flex gap-2">
        <button type="submit" form={formId} className="btn btn-ink" disabled={isSubmitting}>{copy.create}</button>
        <button type="button" className="btn btn-line" onClick={requestClose}>{copy.cancel}</button>
      </div>
    </div>
  );

  return (
    <>
      <RoadmapSidePanel open={open} heading={copy.newHeading} intro={<p>{copy.addToRow(rowTitle)}</p>} footer={footer} onClose={requestClose}>
        <form id={formId} noValidate onSubmit={submit} className="mt-4 flex flex-col gap-3">
          <div className="field">
            <label className="label" htmlFor={ids.title}>{F.title}</label>
            <input id={ids.title} className="input" {...invalid("title", ids.title)} {...register("title")} />
            <FieldError id={`${ids.title}-err`} message={errors.title?.message} />
          </div>

          {krs.isSuccess && !choices.length && <p className="caption">Every initiative needs a Key Result. <Link href="/plans" className="underline">Add one in Plans</Link></p>}
          <Controller
            control={control}
            name="keyResultId"
            render={({ field }) => (
              <div className="field">
                <label className="label" id={ids.krLabel} htmlFor={ids.kr}>{F.keyResult}</label>
                <Popover modal open={krOpen} onOpenChange={setKrOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      id={ids.kr}
                      ref={field.ref}
                      role="combobox"
                      aria-labelledby={ids.krLabel}
                      {...invalid("keyResultId", ids.kr)}
                      className="input flex h-auto min-h-9 items-center justify-between gap-2 whitespace-normal text-left"
                      onBlur={field.onBlur}
                    >
                      <span>{choices.find((k) => k.id === field.value)?.title ?? ""}</span>
                      <ChevronsUpDown size={14} aria-hidden className="shrink-0" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-(--radix-popover-trigger-width) p-0">
                    {/* Plain substring match on title and plan; ids never match. */}
                    <Command label={copy.searchKeyResults} filter={(_, search, words) => ((words ?? []).join(" ").toLowerCase().includes(search.toLowerCase()) ? 1 : 0)}>
                      <CommandInput />
                      <CommandList>
                        {plans.map((p) => (
                          <CommandGroup key={p} heading={p}>
                            {choices.filter((k) => k.planName === p).map((k) => (
                              <CommandItem
                                key={k.id}
                                value={k.id}
                                keywords={[k.title, k.planName]}
                                className="whitespace-normal"
                                onSelect={() => {
                                  field.onChange(k.id);
                                  setKrOpen(false);
                                }}
                              >
                                {k.title}
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        ))}
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
                <FieldError id={`${ids.kr}-err`} message={errors.keyResultId?.message} />
                {krs.isError && <Failed onRetry={() => void krs.refetch()} />}
              </div>
            )}
          />

          <div className="field">
            <label className="label" htmlFor={ids.end}>{F.end}</label>
            <input id={ids.end} type="date" className="input" {...invalid("endDate", ids.end)} {...register("endDate")} />
            <FieldError id={`${ids.end}-err`} message={errors.endDate?.message} />
          </div>
          <div className="field">
            <label className="label" htmlFor={ids.start}>{F.start}</label>
            <input id={ids.start} type="date" className="input" {...invalid("startDate", ids.start)} {...register("startDate")} />
            <FieldError id={`${ids.start}-err`} message={errors.startDate?.message} />
          </div>

          {members.isError && <Failed onRetry={() => void members.refetch()} />}
          <Controller
            control={control}
            name="ownerId"
            render={({ field }) => (
              <SelectField label={F.owner} value={field.value} onValueChange={field.onChange}>
                {peopleOnly(members.data?.members ?? []).map((m) => <SelectItem key={m.userId} value={m.userId}>{m.fullName ?? m.email}</SelectItem>)}
              </SelectField>
            )}
          />
          <Controller
            control={control}
            name="teamId"
            render={({ field }) => (
              <SelectField label={F.team} value={field.value} onValueChange={field.onChange}>
                {teams.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
              </SelectField>
            )}
          />
          <Controller
            control={control}
            name="status"
            render={({ field }) => (
              <SelectField label={F.status} value={field.value} onValueChange={field.onChange}>
                {STATUSES.map((s) => <SelectItem key={s} value={s}>{STATUS_LABELS[s]}</SelectItem>)}
              </SelectField>
            )}
          />
        </form>
      </RoadmapSidePanel>

      {/* Outside the panel, so its Escape never reaches the panel's own Escape (DS15). */}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent aria-describedby={undefined}>
          <AlertDialogTitle>{copy.discardTitle}</AlertDialogTitle>
          <AlertDialogFooter>
            <AlertDialogCancel>{copy.keepEditing}</AlertDialogCancel>
            <AlertDialogAction onClick={leave}>{copy.discard}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
