import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { usePageMeta } from "./use-page-meta";

const meta = (sel: string) => document.head.querySelector<HTMLMetaElement | HTMLLinkElement>(sel);

describe("usePageMeta", () => {
  it("sets title, description, canonical, og tags and robots, then restores them", () => {
    document.title = "Before";
    const { unmount } = renderHook(() =>
      usePageMeta({ title: "Pricing", description: "What it costs.", canonical: "https://example.test/pricing", noindex: true }),
    );
    expect(document.title).toBe("Pricing");
    expect((meta('meta[name="description"]') as HTMLMetaElement).content).toBe("What it costs.");
    expect((meta('link[rel="canonical"]') as HTMLLinkElement).href).toBe("https://example.test/pricing");
    expect((meta('meta[property="og:title"]') as HTMLMetaElement).content).toBe("Pricing");
    expect((meta('meta[property="og:url"]') as HTMLMetaElement).content).toBe("https://example.test/pricing");
    expect((meta('meta[name="robots"]') as HTMLMetaElement).content).toBe("noindex, nofollow");
    expect(meta('meta[name="twitter:title"]')).toHaveAttribute("content", "Pricing");
    expect(meta('meta[name="twitter:description"]')).toHaveAttribute("content", "What it costs.");
    unmount();
    expect(meta('meta[name="twitter:title"]')).toBeNull();
    expect(meta('meta[name="twitter:description"]')).toBeNull();
    expect(document.title).toBe("Before");
    expect(meta('meta[name="robots"]')).toBeNull();
  });
});
