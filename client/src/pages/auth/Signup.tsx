import { AuthPanel } from "@/components/auth/v2/AuthPanel";
import { usePageMeta } from "@/hooks/use-page-meta";
import { BRAND } from "@shared/brand";

export default function Signup() {
  usePageMeta({
    title: `Sign up | ${BRAND.name}`,
    description: `Create your ${BRAND.name} account to start tracking goals and tasks.`,
    canonical: `${BRAND.url}/signup`,
  });
  return <AuthPanel mode="signup" />;
}
