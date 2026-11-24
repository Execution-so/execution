import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { Menu, X } from "lucide-react";
import { BrandMark } from "@/components/public/BrandMark";
import { publicSite } from "@/edition";

export type NavLink = { label: string; href: string };
export const DEFAULT_NAV_LINKS: NavLink[] = publicSite?.nav ?? [];
const requestAccessHref = publicSite?.requestAccessHref;

interface PublicNavbarProps {
  links?: NavLink[];
  homeHref?: string;
}

export function PublicNavbar({ links = DEFAULT_NAV_LINKS, homeHref = "/" }: PublicNavbarProps = {}) {
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const isCurrent = (href: string) => href === location;

  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = "hidden";
    sheetRef.current?.querySelector<HTMLElement>("a,button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return close();
      if (e.key !== "Tab") return;
      // Focus trap: the toggle button plus the sheet's links form the modal group.
      const group = [buttonRef.current, ...Array.from(sheetRef.current?.querySelectorAll<HTMLElement>("a,button") ?? [])].filter((el): el is HTMLElement => !!el);
      const idx = group.indexOf(document.activeElement as HTMLElement);
      if (idx === -1 || (!e.shiftKey && idx === group.length - 1)) { e.preventDefault(); group[0].focus(); }
      else if (e.shiftKey && idx === 0) { e.preventDefault(); group[group.length - 1].focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = ""; document.removeEventListener("keydown", onKey); };
  }, [open]);

  function close() { setOpen(false); buttonRef.current?.focus(); }

  const linkClass = (href: string) => `navlink px-2.5 py-2 rounded-(--r-sm) ${isCurrent(href) ? "text-(--ink-1)" : ""}`;

  return (
    <header className="sticky top-0 z-50 h-[60px] border-b border-(--rule) bg-(--paper)/90 backdrop-blur">
      <div className="wrap h-full flex items-center gap-3">
        <Link asChild href={homeHref}><a href={homeHref} className="flex items-center"><BrandMark withWordmark /></a></Link>
        <nav aria-label="Primary" className="hidden md:flex items-center gap-1 ml-3">
          {links.map((l) => (
            <Link asChild key={l.href} href={l.href}><a href={l.href} className={linkClass(l.href)} aria-current={isCurrent(l.href) ? "page" : undefined}>{l.label}</a></Link>
          ))}
        </nav>
        <div className="flex-1" />
        <div className="hidden md:flex items-center gap-2">
          <Link asChild href="/login"><a href="/login" className="navlink utility-link px-3">Log in</a></Link>
          {requestAccessHref && <Link asChild href={requestAccessHref}><a href={requestAccessHref} className="btn btn-ink btn-sm">Request access</a></Link>}
        </div>
        <button ref={buttonRef} type="button" className="md:hidden btn btn-line btn-sm min-h-[44px] min-w-[44px]" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="mobile-menu" onClick={() => (open ? close() : setOpen(true))}>
          {open ? <X size={18} /> : <Menu size={18} />}
        </button>
      </div>
      {open && (
        <>
          <button type="button" tabIndex={-1} className="fixed inset-0 top-[60px] z-40 md:hidden" onClick={close} aria-hidden="true" />
          <div ref={sheetRef} id="mobile-menu" role="dialog" aria-label="Menu" className="menu fixed left-0 right-0 top-[60px] z-50 md:hidden bg-(--paper) border-b border-(--rule) shadow-(--lift-2) p-4 flex flex-col">
            {links.map((l) => (
              <Link asChild key={l.href} href={l.href} onClick={close}><a href={l.href} className={`navlink block min-h-[48px] flex items-center px-2 text-(length:--step-0) ${isCurrent(l.href) ? "text-(--ink-1)" : ""}`} aria-current={isCurrent(l.href) ? "page" : undefined}>{l.label}</a></Link>
            ))}
            <Link asChild href="/login" onClick={close}><a href="/login" className="navlink block min-h-[48px] flex items-center px-2">Log in</a></Link>
            {requestAccessHref && <Link asChild href={requestAccessHref} onClick={close}><a href={requestAccessHref} className="btn btn-ink btn-block mt-3 min-h-[48px]">Request access</a></Link>}
          </div>
        </>
      )}
    </header>
  );
}
