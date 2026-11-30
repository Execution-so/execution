import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useRegisterGithubApp } from "@/hooks/use-github-app";
import { integrationsCopy } from "@/lib/copy/integrations";
import { GITHUB_LOGIN_MAX, GITHUB_LOGIN_PATTERN, type GithubAppStatus } from "@shared/github-app";

const copy = integrationsCopy.githubApp;

const schema = z.object({
  organization: z
    .string()
    .trim()
    .refine(
      (name) => name === "" || (name.length <= GITHUB_LOGIN_MAX && GITHUB_LOGIN_PATTERN.test(name)),
      copy.badOrganization,
    ),
});

const sameOrigin = (url: string) => {
  try {
    return new URL(url).origin === window.location.origin;
  } catch {
    return false;
  }
};

/** The line for a start the server refused, by the status it answered. */
const startError = (status: string) =>
  status === "400" ? copy.badOrganization : status === "409" ? copy.signInAgain : copy.failed;

/**
 * For a self-hosted server with no GitHub App yet: one button that has GitHub
 * create the app (its manifest flow). GitHub sends the browser back to the
 * server, which keeps the app's key and goes straight on to the install.
 */
export function GithubAppSetup({
  status,
  returnTo,
  waitFor,
  returnError = null,
}: {
  status: GithubAppStatus;
  /** The page the browser lands on at the end, from the server's own list. */
  returnTo: string;
  /** Set while something must come first: the line says what, and the button waits. */
  waitFor?: string;
  /** The last attempt came back from GitHub as a failure. */
  returnError?: string | null;
}) {
  const start = useRegisterGithubApp();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { organization: "" } });

  // GitHub sends the browser back to APP_URL. From a page opened at another
  // address it would arrive there signed out, and the new app's key would be
  // kept nowhere. Said before the trip, not after.
  if (!sameOrigin(status.appUrl)) {
    return (
      <>
        <p className="text-(--ink-2) max-w-(--measure)">{copy.text}</p>
        <div className="alert-drift mt-3 max-w-(--measure)" role="alert">
          {copy.elsewhere(status.appUrl)}
        </div>
      </>
    );
  }

  // Still "opening" after the form is posted: the browser is on its way out.
  const leaving = start.isPending || start.isSuccess;
  const fieldError = errors.organization?.message;
  const message = fieldError ?? (start.isError ? startError(start.error.message) : returnError);

  return (
    <form
      noValidate
      aria-busy={leaving}
      onSubmit={handleSubmit(({ organization }) => start.mutate({ organization: organization || undefined, returnTo }))}
    >
      <p className="text-(--ink-2) max-w-(--measure)">{copy.text}</p>
      {waitFor ? (
        // Nothing to fill in yet: the field comes with the button it belongs to.
        <p className="mt-3 text-(--ink-2) max-w-(--measure)">{waitFor}</p>
      ) : (
        <>
          <div className="field mt-4 max-w-sm">
            <label className="label" htmlFor="github-app-organization">
              {copy.organization}
            </label>
            <input
              id="github-app-organization"
              className="input"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={!!fieldError}
              aria-describedby="github-app-organization-hint"
              {...register("organization")}
            />
          </div>
          <p id="github-app-organization-hint" className="mt-2 text-(--ink-2) max-w-(--measure)">
            {copy.organizationHint}
          </p>
        </>
      )}
      {message && (
        <div className="alert-drift mt-3 max-w-(--measure)" role="alert">
          {message}
        </div>
      )}
      <button type="submit" className="btn btn-ink mt-3" disabled={!!waitFor || leaving}>
        {leaving ? copy.creating : copy.create}
      </button>
      {!waitFor && <p className="mt-2 text-(--ink-2) max-w-(--measure)">{copy.confirmHint}</p>}
    </form>
  );
}
