import { describe, expect, it } from "vitest";
import { OFFICIAL_SOCIAL_LINKS } from "./social-links";

describe("official social destinations", () => {
  it("uses the exact approved official pages and safe new-tab attributes", () => {
    expect(OFFICIAL_SOCIAL_LINKS.instagram).toEqual({
      href: "https://www.instagram.com/mob_e_door/",
      target: "_blank",
      rel: "noopener noreferrer",
    });
    expect(OFFICIAL_SOCIAL_LINKS.linkedin).toEqual({
      href: "https://www.linkedin.com/company/mob-e-door-technologies-private-limited/",
      target: "_blank",
      rel: "noopener noreferrer",
    });
  });
});
