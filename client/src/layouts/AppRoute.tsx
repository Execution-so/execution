import { lazy, Suspense, type ComponentType } from "react";
import { Route, type RouteProps } from "wouter";

// Lazy so the public pages' bundle stays shell-free: the seam
// (edition-shell.tsx) renders AppRoute on every page, and AppLayout imports
// edition.tsx and the app blocks behind it.
const AppLayout = lazy(() => import("./AppLayout").then((m) => ({ default: m.AppLayout })));

/**
 * A route inside the app shell. A <Switch> renders the route it matched in
 * one place, so going from one AppRoute to the next keeps the same AppLayout
 * mounted and swaps only the page under it. A plain <Route> in between, or a
 * `key` on these, remounts the shell (App.test.tsx). The outer Route keeps the
 * shell off a path that does not match, Switch or not.
 *
 * `guest`: what a signed-out visitor gets here, in place of the sign-in redirect.
 */
export function AppRoute({ guest, component, ...route }: RouteProps & { guest?: ComponentType }) {
  if (guest && !localStorage.getItem("accessToken")) return <Route {...route} component={guest} />;
  return (
    <Route {...route}>
      <AppLayout>
        <Suspense fallback={null}>
          <Route {...route} component={component} />
        </Suspense>
      </AppLayout>
    </Route>
  );
}
