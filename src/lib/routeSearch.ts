export type SearchFilterMode = "all" | "name" | "code" | "operator";

export type SearchableRoute = {
  code: string;
  name: string;
  description: string;
};

export function normalizeSearch(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function filterRoutes<T extends SearchableRoute>(
  routes: T[],
  query: string,
  mode: SearchFilterMode,
): T[] {
  const q = normalizeSearch(query);
  if (!q) return routes;
  return routes.filter((r) => {
    if (mode === "code") return normalizeSearch(r.code).includes(q);
    if (mode === "name") return normalizeSearch(r.name).includes(q);
    if (mode === "operator") return normalizeSearch(r.description).includes(q);
    return (
      normalizeSearch(r.code).includes(q) ||
      normalizeSearch(r.name).includes(q) ||
      normalizeSearch(r.description).includes(q)
    );
  });
}