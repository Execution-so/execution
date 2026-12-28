import { Link } from "wouter";
import { PublicShell } from "@/components/public/PublicShell";
import { usePageMeta } from "@/hooks/use-page-meta";
import { BRAND } from "@shared/brand";
import { publicSite } from "@/edition-shell";

export default function NotFound() {
  usePageMeta({ title: `Page not found | ${BRAND.name}`, description: "We couldn’t find this page.", noindex: true });
  return (
    <PublicShell>
      <section className="wrap band text-center">
        <div className="eyebrow">404</div>
        <h1 className="display mt-4">We couldn’t find this page.</h1>
        <p className="mx-auto mt-6">Check the address or use the menu to find what you need.</p>
        <div className="flex flex-wrap justify-center gap-3 mt-8">
          <Link asChild href="/"><a href="/" className="btn btn-ink">Back to the home page</a></Link>
          {publicSite && (
            <Link asChild href={publicSite.requestAccessHref}><a href={publicSite.requestAccessHref} className="btn btn-line">{publicSite.requestAccessLabel}</a></Link>
          )}
        </div>
      </section>
    </PublicShell>
  );
}
