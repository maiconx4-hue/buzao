import { describe, expect, it } from "vitest";
import { findNearbyRoutes } from "@/lib/nearbyRoutes";

describe("nearby routes", () => {
  it("finds every nearby line along segments, not just endpoints", () => {
    const routes = [
      { id: "087", geometry: [[0.03, -51.08], [0.03, -51.05]] },
      { id: "112", geometry: [[0.031, -51.08], [0.031, -51.05]] },
      { id: "far", geometry: [[0.04, -51.08], [0.04, -51.05]] },
    ];
    expect(findNearbyRoutes(routes, [0.03, -51.065]).map((r) => r.id)).toEqual(["087", "112"]);
  });
  it("includes a line 299 metres away and excludes one 301 metres away", () => {
    const latitude = (metres: number) => metres / 6371000 * 180 / Math.PI;
    const routes = [
      { id: "inside", geometry: [[latitude(299), -51.08], [latitude(299), -51.05]] },
      { id: "outside", geometry: [[latitude(301), -51.08], [latitude(301), -51.05]] },
    ];
    expect(findNearbyRoutes(routes, [0, -51.065]).map((r) => r.id)).toEqual(["inside"]);
  });
  it("does not turn empty or invalid geometry into a nearby route", () => {
    const routes = [
      { id: "empty", geometry: [] }, { id: "missing", geometry: null },
      { id: "point", geometry: [[0.03, -51.065]] },
      { id: "invalid", geometry: [[NaN, -51.07], [0.03, -51.06]] },
    ];
    expect(findNearbyRoutes(routes, [0.03, -51.065])).toEqual([]);
  });
});