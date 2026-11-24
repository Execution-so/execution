import { useEffect, type ReactNode } from "react";
import { useLocation } from "wouter";
import { PublicNavbar, type NavLink } from "@/components/PublicNavbar";
import { publicSite } from "@/edition";

interface PublicShellProps {
  children: ReactNode;
  navLinks?: NavLink[];
}

/**
 * The public frame: skip link, nav, main, footer, scoped to the editorial
 * theme via the `.editorial` class on the root (the theme itself is static
 * on <html> in index.html - there is no runtime theme switch anymore).
 */
export function PublicShell({ children, navLinks }: PublicShellProps) {
  const [location] = useLocation();

  // wouter does not scroll to hash fragments; do it after fonts settle (G6).
  // wouter's useLocation is pathname-only, so a same-page anchor click on
  // e.g. /#how never re-renders this component. Re-run on the DOM events
  // that actually change window.location.hash: hashchange (browser back/
  // forward + real anchor navigation) and popstate/pushState/replaceState
  // (wouter 3 patches history and dispatches the latter two itself).
  useEffect(() => {
    const scrollToHash = () => {
      const hash = window.location.hash;
      if (!hash) return;
      // getElementById, not querySelector: `#_=_` (the classic OAuth redirect
      // artefact), `#` and `#2` are all legal hashes and illegal selectors, and
      // querySelector throws SyntaxError on them. decodeURIComponent can throw
      // on a malformed escape, so the whole lookup sits in a try/catch.
      const go = () => {
        try {
          document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: "start" });
        } catch {
          return;
        }
      };
      if (document.fonts?.ready) document.fonts.ready.then(go, go);
      else go();
    };
    scrollToHash();
    const events = ["hashchange", "popstate", "pushState", "replaceState"] as const;
    events.forEach((e) => window.addEventListener(e, scrollToHash));
    return () => events.forEach((e) => window.removeEventListener(e, scrollToHash));
  }, [location]);

  return (
    <div className="editorial min-h-dvh flex flex-col">
      <a href="#content" className="skip-link">Skip to content</a>
      <PublicNavbar links={navLinks} />
      <main id="content" className="flex-1">{children}</main>
      {publicSite && <publicSite.Footer />}
    </div>
  );
}
