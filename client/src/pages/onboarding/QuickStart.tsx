import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { useAuth } from "@/context/AuthContext";
import { useOnboardingConfig } from "@/hooks/use-onboarding-config";
import { getAuthHeaders } from "@/lib/queryClient";
import { BrandMark } from "@/components/public/BrandMark";
import { GithubAppSetup } from "@/components/github/GithubAppSetup";
import { PullRequestsByKeyResult } from "@/components/github/PullRequestsByKeyResult";
import {
  githubReturnError,
  useGithubAppStatus,
  useGithubInstallUrl,
  useGithubReturn,
  usePullRequests,
  type GithubReturn,
} from "@/hooks/use-github-app";
import { useInviteMember } from "@/hooks/use-api";
import { toastInviteLink } from "@/components/settings/invite-toast";
import { onboardingCopy } from "@/lib/copy/onboarding";
import { KR_VALUE_MAX } from "@shared/kr-value";
import { QUICK_START_MAX_KEY_RESULTS, type QuickStartKeyResult } from "@shared/onboarding";
import type { GithubAppStatus } from "@shared/github-app";
import type { PullRequestKeyResult, PullRequestList } from "@shared/github-pull-requests";

/**
 * /onboarding/goals: the way in with no interview. Write up to three Key
 * Results, connect GitHub, see the pull requests under them.
 *
 * The page keeps no step of its own. Which step is done comes from the server
 * (the pull request list says whether Key Results exist and whether GitHub is
 * connected), so the trip to GitHub and back, or a reload, lands on the right
 * step with nothing stored in the browser.
 */

const copy = onboardingCopy.quickStart;
const HERE = "/onboarding/goals";

const rowSchema = z.object({ title: z.string(), from: z.string(), to: z.string(), unit: z.string() });
type Row = z.infer<typeof rowSchema>;

const blank = (text: string) => text.trim() === "";

// Number(), not parseFloat: "12abc" is not 12. A comma is refused as well,
// because "1,5" is one and a half to some readers and fifteen to others.
const isNumber = (text: string) => {
  const n = Number(text);
  return Number.isFinite(n) && Math.abs(n) <= KR_VALUE_MAX;
};

const formSchema = z.object({ keyResults: z.array(rowSchema) }).superRefine(({ keyResults }, ctx) => {
  const errors = copy.keyResults.errors;
  const flag = (row: number, field: "title" | "from" | "to", message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["keyResults", row, field], message });

  let written = 0;
  keyResults.forEach((row, i) => {
    const title = row.title.trim();
    // A row nobody touched is left out, not an error.
    if (!title && blank(row.from) && blank(row.to)) return;
    written += 1;
    if (!title) flag(i, "title", errors.needTitle);
    else if (title.length < 2) flag(i, "title", errors.tooShort);
    if (!blank(row.from) && !isNumber(row.from)) flag(i, "from", errors.needNumber);
    if (blank(row.to)) {
      // A starting number with nowhere to go cannot be tracked.
      if (!blank(row.from)) flag(i, "to", errors.needTo);
    } else if (!isNumber(row.to)) flag(i, "to", errors.needNumber);
  });
  if (written === 0) flag(0, "title", errors.needOne);
});
type FormValues = z.infer<typeof formSchema>;

/** The rows a person filled in, as the server takes them. Run it on validated rows. */
export function toKeyResults(rows: Row[]): QuickStartKeyResult[] {
  return rows
    .filter((row) => !blank(row.title))
    .map((row) => {
      const title = row.title.trim();
      // No To: the server tracks it from 0 to 100 percent, and a unit would mean nothing.
      if (blank(row.to)) return { title };
      const unit = row.unit.trim();
      return {
        title,
        ...(blank(row.from) ? {} : { from: Number(row.from) }),
        to: Number(row.to),
        ...(unit ? { unit } : {}),
      };
    });
}

export default function QuickStart() {
  const { user, isLoading, currentWorkspace, refreshUser } = useAuth();
  const { data: config } = useOnboardingConfig(currentWorkspace?.id);
  // A self-hosted server opens here, not on the interview (the one that offers sample data).
  const selfHosted = Boolean(config?.sampleDataAvailable);
  const [, setLocation] = useLocation();
  const list = usePullRequests();
  // Asked only where the server has no GitHub App: may this person create one.
  const githubApp = useGithubAppStatus(list.data?.appConfigured === false);
  // Read here, once, and not in the step that shows it: that step mounts only
  // after the list has loaded.
  const githubReturn = useGithubReturn();

  // The quick start writes the creator's plan, which only the owner may do
  // (the server answers anyone else 403): a member who joined goes to Momentum.
  const notOwner = !!currentWorkspace && currentWorkspace.role !== "owner";
  useEffect(() => {
    if (!isLoading && !user) setLocation("/login");
    else if (notOwner) setLocation("/dashboard");
  }, [isLoading, user, notOwner, setLocation]);

  // Every hook of this component is above this line.
  if (!user || notOwner) return null;

  const data = list.data;
  const saved = !!data && data.keyResults.length > 0;
  // One primary button at a time: while GitHub can still be connected (or its
  // app created first), that is the next step and the way out stays quiet.
  const githubIsNext = !!data && !data.connected && (data.appConfigured || !!githubApp.data?.canRegister);

  return (
    <div className="min-h-dvh bg-(--paper) flex flex-col">
      <header className="topbar">
        <BrandMark withWordmark />
        <span className="stamp stamp-accent ml-auto">{copy.stamp}</span>
      </header>

      <main className="flex-1">
        {/* .content: the kit's hook for links in running text (accent, underline on hover). */}
        <div className="content max-w-(--wide) mx-auto px-6 py-8">
          <p className="eyebrow">{copy.eyebrow}</p>
          <h1 className="display mt-2" style={{ fontSize: "var(--step-4)" }}>
            {copy.title}
          </h1>
          <p className="mt-3 text-(--ink-2) max-w-(--measure)">{copy.intro}</p>

          {list.isError && (
            <div className="alert-drift mt-6" role="alert">
              {copy.loadFailed}
            </div>
          )}

          {data && currentWorkspace && (
            <>
              <section aria-labelledby="quick-start-key-results">
                <div className="rulehead">
                  <h2 id="quick-start-key-results">{copy.keyResults.heading}</h2>
                </div>
                {saved ? (
                  <>
                    <KeyResultsSaved keyResults={data.keyResults} />
                    {/* Asked of the owner (only they reach this page), about the Key Results just written here. */}
                    {data.keyResults.length <= QUICK_START_MAX_KEY_RESULTS && (
                      <GoalOwnerForm
                        workspaceId={currentWorkspace.id}
                        workspaceName={currentWorkspace.name}
                        keyResults={data.keyResults}
                      />
                    )}
                  </>
                ) : (
                  <KeyResultsForm
                    workspaceId={currentWorkspace.id}
                    onSaved={async () => {
                      // Saving ends onboarding on the server. AuthContext reads that
                      // flag again only when asked, and the dashboard depends on it.
                      await refreshUser();
                      await list.refetch();
                    }}
                  />
                )}
              </section>

              <section aria-labelledby="quick-start-github">
                <div className="rulehead">
                  <h2 id="quick-start-github">{copy.github.heading}</h2>
                </div>
                <GithubStep
                  data={data}
                  saved={saved}
                  githubReturn={githubReturn}
                  app={githubApp.data}
                  appLoading={githubApp.isLoading}
                />
              </section>

              {saved && data.connected ? (
                <PullRequestsByKeyResult heading={copy.pullRequests.heading} />
              ) : (
                <section aria-labelledby="quick-start-pull-requests">
                  <div className="rulehead">
                    <h2 id="quick-start-pull-requests">{copy.pullRequests.heading}</h2>
                  </div>
                  <p className="text-(--ink-2)">{copy.pullRequests.waiting}</p>
                </section>
              )}
            </>
          )}

          <div className="mt-8">
            {saved ? (
              <Link href="/dashboard" className={`btn ${githubIsNext ? "btn-line" : "btn-ink"}`}>
                {copy.finish}
              </Link>
            ) : (
              <Link href="/onboarding?interview=1" className="btn btn-line">
                {!selfHosted ? copy.back : config?.aiConfigured === false ? copy.sampleData : copy.interview}
              </Link>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

function KeyResultsSaved({ keyResults }: { keyResults: PullRequestKeyResult[] }) {
  const [first] = keyResults;
  const onePlan = keyResults.every((kr) => kr.planId === first.planId);
  return (
    <p className="text-(--ink-2)">
      {onePlan
        ? copy.keyResults.saved(keyResults.length, first.planName)
        : copy.keyResults.savedAcrossPlans(keyResults.length)}{" "}
      <Link href={onePlan ? `/plans/${first.planId}` : "/plans"}>
        {onePlan ? copy.keyResults.openPlan : copy.keyResults.openPlans}
      </Link>
    </p>
  );
}

const ownerSchema = z.object({ email: z.string().trim().email(copy.owner.errors.invalid) });

/**
 * "Who owns these Key Results?" An address sends that person an invitation in
 * the writer's name, and joining by it makes them the owner. Nothing is sent
 * without the button, and the question can be left unanswered.
 */
function GoalOwnerForm({
  workspaceId,
  workspaceName,
  keyResults,
}: {
  workspaceId: string;
  workspaceName: string;
  keyResults: PullRequestKeyResult[];
}) {
  const invite = useInviteMember(workspaceId);
  const [selected, setSelected] = useState(() => keyResults.map(kr => kr.id));
  const keyResultIds = keyResults.filter(kr => selected.includes(kr.id)).map(kr => kr.id);
  const [sent, setSent] = useState<{ email: string; mailed: boolean } | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<z.infer<typeof ownerSchema>>({ resolver: zodResolver(ownerSchema), defaultValues: { email: "" } });

  const onSubmit = handleSubmit(({ email }) =>
    invite.mutate(
      { email, keyResultIds },
      {
        onSuccess: (result) => {
          // A server with no email hands the link over in a toast instead.
          setSent({ email, mailed: !toastInviteLink(result, email) });
          reset();
        },
      },
    ),
  );

  return (
    <form onSubmit={onSubmit} noValidate className="mt-4 max-w-(--measure)" aria-busy={invite.isPending}>
      <fieldset className="mb-3" disabled={invite.isPending}>
        <legend className="label">Select goals for the new workspace editor</legend>
        {keyResults.map(kr => <label key={kr.id} className="flex items-center gap-2 py-1">
          <input type="checkbox" checked={selected.includes(kr.id)} onChange={e => {
            setSent(null);
            setSelected(e.target.checked ? [...selected, kr.id] : selected.filter(id => id !== kr.id));
          }} />{kr.title}
        </label>)}
      </fieldset>
      <div className="field">
        <label className="label" htmlFor="quick-start-owner-email">
          {copy.owner.label(keyResultIds.length)}
        </label>
        <input
          id="quick-start-owner-email"
          type="email"
          className="input"
          autoComplete="off"
          aria-invalid={!!errors.email}
          aria-describedby="quick-start-owner-hint"
          {...register("email")}
        />
      </div>
      <p className="caption mt-2" id="quick-start-owner-hint">
        {copy.owner.hint(workspaceName)}
      </p>
      {errors.email && (
        <div className="alert-drift mt-3" role="alert">
          {errors.email.message}
        </div>
      )}
      {invite.isError && (
        <div className="alert-drift mt-3" role="alert">
          {/* apiRequest words a failure as "<status>: <message>". 409: already a member. */}
          {invite.error.message.startsWith("409") ? copy.owner.errors.member : copy.owner.errors.failed}
        </div>
      )}
      {sent && !invite.isPending && !invite.isError && (
        <p className="mt-3" role="status">
          {sent.mailed ? copy.owner.sent(sent.email) : copy.owner.made(sent.email)}
        </p>
      )}
      <button type="submit" className="btn btn-line mt-3" disabled={invite.isPending || keyResultIds.length === 0}>
        {invite.isPending ? copy.owner.sending : copy.owner.send}
      </button>
    </form>
  );
}

function KeyResultsForm({ workspaceId, onSaved }: { workspaceId: string; onSaved: () => Promise<void> }) {
  const errorCopy = copy.keyResults.errors;
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      keyResults: Array.from({ length: QUICK_START_MAX_KEY_RESULTS }, () => ({ title: "", from: "", to: "", unit: "" })),
    },
  });

  const save = useMutation({
    mutationFn: async (keyResults: QuickStartKeyResult[]) => {
      const res = await fetch("/api/onboarding/quick-start", {
        method: "POST",
        // This path reads the workspace from the header, not from the address.
        headers: { ...getAuthHeaders(), "Content-Type": "application/json", "x-workspace-id": workspaceId },
        body: JSON.stringify({ keyResults }),
      });
      if (!res.ok) throw new Error(String(res.status));
    },
    onSuccess: onSaved,
  });

  // A field that fails gets the focus: react-hook-form does that by default.
  const onSubmit = handleSubmit((values) => save.mutate(toKeyResults(values.keyResults)));

  return (
    <form onSubmit={onSubmit} noValidate aria-busy={save.isPending}>
      <p className="text-(--ink-2) max-w-(--measure)">{copy.keyResults.hint}</p>

      {Array.from({ length: QUICK_START_MAX_KEY_RESULTS }, (_, i) => {
        const rowErrors = errors.keyResults?.[i];
        const message = rowErrors?.title?.message ?? rowErrors?.from?.message ?? rowErrors?.to?.message;
        const id = (part: string) => `quick-start-kr-${i}-${part}`;
        const field = (name: keyof Row, label: string, input: React.InputHTMLAttributes<HTMLInputElement>) => (
          <div className={`field ${name === "title" ? "col-span-3 md:col-span-1" : ""}`}>
            <label className="label" id={id(`${name}-label`)} htmlFor={id(name)}>
              {label}
            </label>
            <input
              id={id(name)}
              className="input"
              aria-invalid={name !== "unit" && !!rowErrors?.[name]}
              aria-describedby={message ? id("error") : undefined}
              {...input}
              {...register(`keyResults.${i}.${name}`)}
            />
          </div>
        );
        return (
          // The group takes its name from the title label, so "From" in row 2
          // is read as "Key Result 2, From".
          <div
            key={i}
            role="group"
            aria-labelledby={id("title-label")}
            className="mt-4 grid grid-cols-3 gap-3 md:grid-cols-[minmax(0,1fr)_110px_110px_130px]"
          >
            {field("title", copy.keyResults.title(i + 1), { maxLength: 200 })}
            {field("from", copy.keyResults.from, { inputMode: "decimal" })}
            {field("to", copy.keyResults.to, { inputMode: "decimal" })}
            {field("unit", copy.keyResults.unit, { maxLength: 50 })}
            {message && (
              <div className="alert-drift col-span-3 md:col-span-4" id={id("error")} role="alert">
                {message}
              </div>
            )}
          </div>
        );
      })}

      {save.isError && (
        <div className="alert-drift mt-4" role="alert">
          {save.error.message === "409" ? errorCopy.alreadySetUp : errorCopy.failed}
        </div>
      )}
      <button type="submit" className="btn btn-ink mt-4" disabled={save.isPending}>
        {save.isPending ? copy.keyResults.saving : copy.keyResults.save}
      </button>
    </form>
  );
}

function GithubStep({
  data,
  saved,
  githubReturn,
  app,
  appLoading,
}: {
  data: PullRequestList;
  saved: boolean;
  githubReturn: GithubReturn | null;
  /** Asked only while the server has no GitHub App. */
  app: GithubAppStatus | undefined;
  appLoading: boolean;
}) {
  const installUrl = useGithubInstallUrl();
  const { currentWorkspace } = useAuth();
  const { data: config } = useOnboardingConfig(currentWorkspace?.id);

  if (data.connected) return <p className="text-(--ink-2)">{copy.github.connected}</p>;
  if (!data.appConfigured) {
    // Nothing while the server is asked, so the "no app" line does not show
    // for a moment ahead of the way to make one.
    if (appLoading) return null;
    return app?.canRegister ? (
      <GithubAppSetup
        status={app}
        returnTo={HERE}
        waitFor={saved ? undefined : copy.github.afterKeyResults}
        returnError={githubReturn?.outcome === "error" ? githubReturnError(githubReturn) : null}
      />
    ) : (
      <p className="text-(--ink-2) max-w-(--measure)">{config?.sampleDataAvailable ? copy.github.notConfigured : "GitHub is unavailable right now. You can keep working with your goals and connect later from Integrations."}</p>
    );
  }

  // Still "opening" after the link arrives: the browser is on its way out.
  const leaving = installUrl.isPending || installUrl.isSuccess;
  return (
    <>
      <p className="text-(--ink-2) max-w-(--measure)">{saved ? copy.github.text : copy.github.afterKeyResults}</p>
      {githubReturn?.outcome === "error" && !installUrl.isError && (
        <div className="alert-drift mt-3" role="alert">
          {githubReturnError(githubReturn)}
        </div>
      )}
      {installUrl.isError && (
        <div className="alert-drift mt-3" role="alert">
          {copy.github.unreachable}
        </div>
      )}
      <button
        type="button"
        className="btn btn-ink mt-3"
        disabled={!saved || leaving}
        onClick={() =>
          installUrl.mutate(HERE, {
            onSuccess: (url) => {
              window.location.href = url;
            },
          })
        }
      >
        {leaving ? copy.github.connecting : copy.github.connect}
      </button>
    </>
  );
}
