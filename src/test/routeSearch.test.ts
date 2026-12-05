import { describe, expect, it } from "vitest";
import { filterRoutes } from "@/lib/routeSearch";

const ROUTES = [
  { id: "1", code: "087", name: "Novo Buritizal - São Camilo", description: "Capital Morena" },
  { id: "2", code: "112", name: "Zerão - São Camilo", description: "Expresso Marco Zero" },
  { id: "3", code: "118", name: "Amazonas - São Camilo", description: "Sião Thur" },
  { id: "4", code: "512", name: "Jardim - São Camilo", description: "Expresso União" },
];

describe("routeSearch filterRoutes", () => {
  it("filters by line code only when mode is code", () => {
    const res = filterRoutes(ROUTES, "112", "code");
    expect(res.map((r) => r.code)).toEqual(["112"]);
    expect(filterRoutes(ROUTES, "Zerão", "code")).toEqual([]);
  });

  it("filters by line name ignoring case and accents when mode is name", () => {
    const res = filterRoutes(ROUTES, "zerao", "name");
    expect(res.map((r) => r.code)).toEqual(["112"]);
    expect(filterRoutes(ROUTES, "Capital Morena", "name")).toEqual([]);
  });

  it("filters by operator name ignoring case and accents when mode is operator", () => {
    const res = filterRoutes(ROUTES, "siao", "operator");
    expect(res.map((r) => r.code)).toEqual(["118"]);
    expect(filterRoutes(ROUTES, "118", "operator")).toEqual([]);
  });

  it("matches code, name or operator when mode is all", () => {
    expect(filterRoutes(ROUTES, "087", "all").map((r) => r.code)).toEqual(["087"]);
    expect(filterRoutes(ROUTES, "jardim", "all").map((r) => r.code)).toEqual(["512"]);
    expect(filterRoutes(ROUTES, "expresso", "all").map((r) => r.code)).toEqual(["112", "512"]);
  });

  it("returns all routes when query is blank", () => {
    expect(filterRoutes(ROUTES, "   ", "operator")).toHaveLength(4);
  });
});