import { AuthPanel } from "@/components/auth/v2/AuthPanel";
import { usePageMeta } from "@/hooks/use-page-meta";
import { BRAND } from "@shared/brand";

export default function Login() {
  usePageMeta({
    title: `Log in | ${BRAND.name}`,
    description: `Sign in to ${BRAND.name}.`,
    canonical: `${BRAND.url}/login`,
  });
  return <AuthPanel mode="signin" />;
}
