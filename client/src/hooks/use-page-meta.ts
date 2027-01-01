import { useEffect } from "react";

export interface PageMeta {
  title: string;
  /** A more specific browser tab title that stays out of social previews. */
  tabTitle?: string;
  description: string;
  canonical?: string;
  noindex?: boolean;
}

function upsert(selector: string, create: () => HTMLElement, set: (el: HTMLElement) => void): () => void {
  const existing = document.head.querySelector<HTMLElement>(selector);
  const el = existing ?? create();
  const before = existing ? el.outerHTML : null;
  set(el);
  if (!existing) document.head.appendChild(el);
  return () => {
    if (before === null) el.remove();
    else el.outerHTML = before;
  };
}

const metaByName = (name: string, content: string) =>
  upsert(`meta[name="${name}"]`, () => Object.assign(document.createElement("meta"), { name }), (el) => el.setAttribute("content", content));
const metaByProp = (property: string, content: string) =>
  upsert(`meta[property="${property}"]`, () => { const m = document.createElement("meta"); m.setAttribute("property", property); return m; }, (el) => el.setAttribute("content", content));

/** Per-page head tags for the public pages (spec E7). Restores the previous values on unmount. */
export function usePageMeta({ title, tabTitle, description, canonical, noindex }: PageMeta): void {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = tabTitle ?? title;
    const undo = [
      metaByName("description", description),
      metaByName("twitter:title", title),
      metaByName("twitter:description", description),
      metaByProp("og:title", title),
      metaByProp("og:description", description),
    ];
    if (canonical) {
      undo.push(upsert('link[rel="canonical"]', () => Object.assign(document.createElement("link"), { rel: "canonical" }), (el) => el.setAttribute("href", canonical)));
      undo.push(metaByProp("og:url", canonical));
    }
    if (noindex) undo.push(metaByName("robots", "noindex, nofollow"));
    return () => {
      document.title = previousTitle;
      undo.reverse().forEach((fn) => fn());
    };
  }, [title, tabTitle, description, canonical, noindex]);
}
