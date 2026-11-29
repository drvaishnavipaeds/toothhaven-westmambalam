import { describe, expect, it } from "vitest";
import {
  cleanWebsiteItems,
  emptyWebsiteItem,
  isValidHttpsUrl,
  normalizeSectionOrder,
  serviceFromRow,
  slugify,
} from "@/lib/website-content";

describe("website content rules", () => {
  it("preserves the saved homepage order and inserts a new custom section after About", () => {
    expect(normalizeSectionOrder(["services", "home", "about"], ["visiting-consultants"])).toEqual([
      "services", "home", "about", "visiting-consultants", "home-visit", "testimonials", "appointment", "contact",
    ]);
  });

  it("removes stale and duplicate section keys without duplicating built-ins", () => {
    const order = normalizeSectionOrder(["home", "home", "deleted-section", "contact"]);
    expect(order.filter((key) => key === "home")).toHaveLength(1);
    expect(order).not.toContain("deleted-section");
    expect(order).toHaveLength(7);
  });

  it("creates stable web addresses and accepts only secure media links", () => {
    expect(slugify(" Visiting Consultants & Specialists ")).toBe("visiting-consultants-specialists");
    expect(isValidHttpsUrl("https://www.toothhaven.in/image.jpg")).toBe(true);
    expect(isValidHttpsUrl("http://example.com/image.jpg")).toBe(false);
    expect(isValidHttpsUrl("javascript:alert(1)")).toBe(false);
    expect(isValidHttpsUrl("")).toBe(true);
  });

  it("uses English fallbacks when Tamil service fields are empty", () => {
    const service = serviceFromRow({
      id: "service-1", slug: "consultation", icon: "Smile", name_en: "Consultation", name_ta: null,
      short_description_en: "Dental assessment", short_description_ta: null,
      about_en: "A complete dental assessment.", about_ta: null,
      highlights_en: ["Examination"], highlights_ta: [], faqs: [], sort_order: 10, is_published: true,
    });
    expect(service.ta).toBe("Consultation");
    expect(service.descTa).toBe("Dental assessment");
    expect(service.aboutTa).toBe("A complete dental assessment.");
  });

  it("discards empty cards and trims saved consultant content", () => {
    const item = { ...emptyWebsiteItem(), name_en: "  Dr. Example  ", role_en: "  Consultant  " };
    expect(cleanWebsiteItems([emptyWebsiteItem(), item])).toEqual([
      { ...emptyWebsiteItem(), name_en: "Dr. Example", role_en: "Consultant" },
    ]);
  });
});
