import { Link } from "wouter";
import { PublicShell } from "@/components/public/PublicShell";
import { usePageMeta } from "@/hooks/use-page-meta";
import { BRAND } from "@shared/brand";
import { publicSite } from "@/edition";

export default function NotFound() {
  usePageMeta({ title: `Page not found | ${BRAND.name}`, description: "This page moved or never existed.", noindex: true });
  return (
    <PublicShell navLinks={[]}>
      <section className="wrap band text-center">
        <div className="eyebrow">404</div>
        <h1 className="display mt-4">This page moved or never existed.</h1>
        <p className="mx-auto mt-6">Check the address, or start from the home page.</p>
        <div className="flex flex-wrap justify-center gap-3 mt-8">
          <Link asChild href="/"><a href="/" className="btn btn-ink">Back to the home page</a></Link>
          {publicSite && (
            <Link asChild href={publicSite.requestAccessHref}><a href={publicSite.requestAccessHref} className="btn btn-line">Request access</a></Link>
          )}
        </div>
      </section>
    </PublicShell>
  );
}
