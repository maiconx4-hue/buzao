import { describe, expect, it } from "vitest";
import { showAdminNavigation } from "@/lib/adminNavigation";

describe("admin navigation visibility", () => {
  it("shows the gear for the signed-in designated administrator only", () => {
    expect(showAdminNavigation({ email: "maicon.x4@gmail.com" }, true)).toBe(true);
    expect(showAdminNavigation({ email: "another@example.com" }, true)).toBe(false);
  });

  it("requires confirmed administrator access even for the designated email", () => {
    expect(showAdminNavigation({ email: "maicon.x4@gmail.com" }, false)).toBe(false);
  });

  it("hides the gear when signed out or missing an email", () => {
    expect(showAdminNavigation(null, true)).toBe(false);
    expect(showAdminNavigation({}, true)).toBe(false);
  });
});