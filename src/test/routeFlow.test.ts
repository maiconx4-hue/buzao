import { describe, expect, it } from "vitest";
import { measureRoute, pointAlongRoute, routeLabelCandidates, routePresentation, shouldShowRouteFlow, shouldShowRouteLabel, visibleRouteSegments } from "@/lib/routeFlow";

describe("active route presentation", () => {
  it("keeps a clicked bus clean even after a balloon was selected", () => {
    expect(routePresentation(false, "bus-087", "087")).toEqual({ cleanMap: true, flowRouteId: null });
  });
  it("animates only a balloon selection, not a line or filter selection", () => {
    expect(routePresentation(false, null, "087")).toEqual({ cleanMap: false, flowRouteId: "087" });
    expect(routePresentation(false, null, null).flowRouteId).toBeNull();
  });
  it("keeps sharing clean even before a bus id arrives", () => {
    expect(routePresentation(true, null, "087")).toEqual({ cleanMap: true, flowRouteId: null });
  });
  it("disables flow throughout sharing and restores selection animation afterward", () => {
    expect(shouldShowRouteFlow("087", 16, true)).toBe(false);
    expect(shouldShowRouteFlow("087", 16, false)).toBe(true);
  });
  it("hides every nearby balloon during sharing and restores inactive references afterward", () => {
    expect(shouldShowRouteLabel("087", "087", ["087", "112"], true)).toBe(false);
    expect(shouldShowRouteLabel("112", "087", ["087", "112"], true)).toBe(false);
    expect(shouldShowRouteLabel("112", "087", ["087", "112"], false)).toBe(true);
  });
  it("shows flow only for an active line at zoom 14 or closer", () => {
    expect(shouldShowRouteFlow("087", 13)).toBe(false);
    expect(shouldShowRouteFlow("087", 14)).toBe(true);
    expect(shouldShowRouteFlow("087", 16)).toBe(true);
    expect(shouldShowRouteFlow(null, 16)).toBe(false);
  });
  it("hides the selected or followed line balloon and restores it when another line is selected", () => {
    expect(shouldShowRouteLabel("087", "087", ["087", "112"])).toBe(false);
    expect(shouldShowRouteLabel("087", "112", ["087", "112"])).toBe(true);
    expect(shouldShowRouteLabel("112", "112", ["087", "112"])).toBe(false);
  });
  it("shows balloons only during nearby-line discovery", () => {
    expect(shouldShowRouteLabel("087", null, ["087"])).toBe(true);
    expect(shouldShowRouteLabel("087", null, [])).toBe(false);
  });
});

describe("route direction", () => {
  it("moves from the first point toward the last, including bends", () => {
    const route = measureRoute([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }]);
    expect(pointAlongRoute(route.segments, 50)).toEqual({ x: 50, y: 0, angle: 0 });
    expect(pointAlongRoute(route.segments, 150)).toEqual({ x: 100, y: 50, angle: 90 });
    expect(pointAlongRoute(route.segments, 201)).toBeNull();
  });
  it("reverses direction when the route order reverses", () => {
    const route = measureRoute([{ x: 100, y: 0 }, { x: 0, y: 0 }]);
    expect(pointAlongRoute(route.segments, 25)).toEqual({ x: 75, y: 0, angle: 180 });
  });
  it("ignores repeated and invalid points without breaking animation", () => {
    expect(measureRoute([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 }]).length).toBe(100);
    expect(pointAlongRoute(measureRoute([]).segments, 0)).toBeNull();
  });
  it("anchors balloons on visible segments after zoom even with offscreen endpoints", () => {
    const route = measureRoute([{ x: -500, y: 100 }, { x: 800, y: 100 }]);
    expect(routeLabelCandidates(route.segments, { left: 80, top: 60, right: 300, bottom: 200 })[0]).toEqual({ x: 190, y: 100 });
    expect(routeLabelCandidates(route.segments, { left: 0, top: 300, right: 300, bottom: 400 })).toEqual([]);
  });
  it("preserves flow distance across clipping and zoom, rather than spacing arrows over offscreen geometry", () => {
    const route = measureRoute([{ x: -10000, y: 100 }, { x: 10000, y: 100 }]);
    const visible = visibleRouteSegments(route.segments, { left: 0, top: 0, right: 393, bottom: 617 });
    expect(visible[0]?.start).toBe(10000);
    expect(visible[0]?.length).toBeCloseTo(393);
    const point = pointAlongRoute(visible, 10070);
    expect(point?.x).toBeCloseTo(70);
    expect(point?.y).toBe(100);
    expect(point?.angle).toBe(0);
  });
});