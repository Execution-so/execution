import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { Github, Menu, X } from "lucide-react";
import { BrandMark } from "@/components/public/BrandMark";
import { publicSite } from "@/edition-shell";

const links = publicSite?.nav ?? [];
const source = publicSite?.source;
const requestAccessHref = publicSite?.requestAccessHref;
const requestAccessLabel = publicSite?.requestAccessLabel;

export function PublicNavbar() {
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
    // The desktop header replaces the drawer at lg. Release its focus and scroll locks too.
    const desktop = window.matchMedia("(min-width: 64rem)");
    const onResize = () => { if (desktop.matches) setOpen(false); };
    desktop.addEventListener("change", onResize);
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey);
      desktop.removeEventListener("change", onResize);
    };
  }, [open]);

  function close() { setOpen(false); buttonRef.current?.focus(); }

  const linkClass = (href: string) => `navlink whitespace-nowrap px-2.5 py-2 rounded-(--r-sm) ${isCurrent(href) ? "text-(--ink-1)" : ""}`;

  return (
    <header className="sticky top-0 z-50 h-[60px] border-b border-(--rule) bg-(--paper)/90 backdrop-blur">
      <div className="wrap h-full flex items-center gap-1 sm:gap-3">
        <Link asChild href="/"><a href="/" className="flex items-center shrink-0"><BrandMark withWordmark /></a></Link>
        <nav aria-label="Primary" className="hidden lg:flex items-center gap-1 ml-3">
          {links.map((l) => (
            <Link asChild key={l.href} href={l.href}><a href={l.href} className={linkClass(l.href)} aria-current={isCurrent(l.href) ? "page" : undefined}>{l.label}</a></Link>
          ))}
        </nav>
        <div className="flex-1" />
        {source && (
          <a
            href={source.href}
            target={source.private ? undefined : "_blank"}
            rel="noopener noreferrer"
            className="navlink flex min-h-[44px] items-center gap-1.5 whitespace-nowrap px-1.5"
            title={source.private ? "Learn about the self-hosted edition. The repository is still private." : "View the self-hosted edition on GitHub"}
          >
            <Github size={17} aria-hidden="true" className="hidden min-[375px]:block" />
            GitHub{" "}
            {source.private && <span className="text-[11px] text-(--ink-3)">Private</span>}
          </a>
        )}
        <div className="hidden lg:flex items-center gap-2 shrink-0">
          {requestAccessHref === "/waitlist" && <Link href="/signup" className="navlink utility-link whitespace-nowrap">Have a code?</Link>}
          <Link asChild href="/login"><a href="/login" className="navlink utility-link whitespace-nowrap px-3">Log in</a></Link>
          {requestAccessHref && <Link asChild href={requestAccessHref}><a href={requestAccessHref} className="btn btn-ink btn-sm whitespace-nowrap">{requestAccessLabel}</a></Link>}
        </div>
        <button ref={buttonRef} type="button" className="lg:hidden btn btn-line btn-sm min-h-[44px] min-w-[44px]" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="mobile-menu" onClick={() => (open ? close() : setOpen(true))}>
          {open ? <X size={18} /> : <Menu size={18} />}
        </button>
      </div>
      {open && (
        <>
          <button type="button" tabIndex={-1} className="fixed inset-0 top-[60px] z-40 lg:hidden" onClick={close} aria-hidden="true" />
          <div ref={sheetRef} id="mobile-menu" role="dialog" aria-label="Menu" className="menu max-h-[calc(100dvh-60px)] overflow-y-auto fixed left-0 right-0 top-[60px] z-50 lg:hidden bg-(--paper) border-b border-(--rule) shadow-(--lift-2) p-4 flex flex-col">
            {links.map((l) => (
              <Link asChild key={l.href} href={l.href} onClick={close}><a href={l.href} className={`navlink block min-h-[48px] flex items-center px-2 text-(length:--step-0) ${isCurrent(l.href) ? "text-(--ink-1)" : ""}`} aria-current={isCurrent(l.href) ? "page" : undefined}>{l.label}</a></Link>
            ))}
            {requestAccessHref === "/waitlist" && <Link href="/signup" onClick={close} className="navlink block py-3 px-2">Have a code?</Link>}
            <Link asChild href="/login" onClick={close}><a href="/login" className="navlink block min-h-[48px] flex items-center px-2">Log in</a></Link>
            {requestAccessHref && <Link asChild href={requestAccessHref} onClick={close}><a href={requestAccessHref} className="btn btn-ink btn-block mt-3 min-h-[48px]">{requestAccessLabel}</a></Link>}
          </div>
        </>
      )}
    </header>
  );
}
