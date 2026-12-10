import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { ClientOnly, Link, createFileRoute } from "@tanstack/react-router";
import { Bus, ChevronDown, ChevronUp, Clock, Crosshair, Info, LocateFixed, Radio, Search, Settings, ShieldCheck, Signal, Square, User, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMapData, type BusGroup } from "@/hooks/useMapData";
import { getBridge } from "@/lib/nativeGps";
import { useGpsShare } from "@/hooks/useGpsShare";
import { useAuth } from "@/hooks/useAuth";
import { formatAge, groupState } from "@/lib/freshness";
import { formatDistance, haversine, isLatLngArray, snapToPath, type LatLng } from "@/lib/geo";
import { levelLabel } from "@/lib/levels";
import { ShareFlow } from "@/components/ShareFlow";
import { IndicatorGrid } from "@/components/IndicatorGrid";
import { friendlyError } from "@/lib/errors";
import { filterRoutes, type SearchFilterMode } from "@/lib/routeSearch";
import { showAdminNavigation } from "@/lib/adminNavigation";
import { findNearbyRoutes } from "@/lib/nearbyRoutes";

const BusMap = lazy(() => import("@/components/map/BusMap"));

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Bus AP — ônibus colaborativo em tempo real" },
      {
        name: "description",
        content:
          "Veja rotas e posições colaborativas de ônibus em Macapá, compartilhadas voluntariamente por passageiros e motoristas.",
      },
      { property: "og:title", content: "Bus AP" },
      {
        property: "og:description",
        content: "Rotas e posições colaborativas de ônibus em Macapá, em tempo real.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

const MATCH_TEXT: Record<string, string> = {
  new_group: "Você iniciou um novo acompanhamento nesta linha.",
  joined_active: "Sua posição foi agrupada a um ônibus já acompanhado por outros colaboradores.",
  joined_stale:
    "Sua posição é compatível com a última posição conhecida; você está atualizando esse ônibus.",
  target_mismatch:
    "Sua posição não é compatível com a última posição conhecida. Iniciamos um acompanhamento independente.",
  resumed: "Este aparelho já estava compartilhando: a sessão foi retomada.",
};

function useBoxHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setHeight(Math.round(el.getBoundingClientRect().height));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, height] as const;
}

function Index() {
  const { routes, groups, settings, loading, error, live } = useMapData();
  const { user, isAdmin } = useAuth();
  const share = useGpsShare();
  const [headerRef, headerH] = useBoxHeight<HTMLElement>();
  const [sheetRef, sheetH] = useBoxHeight<HTMLElement>();
  const [routeFilter, setRouteFilter] = useState<string | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [selectedRoute, setSelectedRoute] = useState<string | null>(null);
  const [balloonRouteId, setBalloonRouteId] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [shareCtx, setShareCtx] = useState<{ route: string | null; group: string | null }>({
    route: null,
    group: null,
  });
  const [userPos, setUserPos] = useState<LatLng | null>(null);
  const [nearbyPosition, setNearbyPosition] = useState<LatLng | null>(null);
  const [locating, setLocating] = useState(false);
  const [focus, setFocus] = useState<{ pos: LatLng; zoom: number; key: number } | null>(null);
  const [fitRoute, setFitRoute] = useState<{ id: string; key: number } | null>(null);
  const [nameTip, setNameTip] = useState<string | null>(null);
  const [locMsg, setLocMsg] = useState<string | null>(null);
  const [shareExpanded, setShareExpanded] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMode, setSearchMode] = useState<SearchFilterMode>("all");
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  const timeout = settings["session_timeout_s"] ?? 60;
  const retention = settings["stale_retention_s"] ?? 900;
  const routeById = useMemo(() => new Map(routes.map((r) => [r.id, r])), [routes]);
  const filteredRoutes = useMemo(
    () => filterRoutes(routes, searchQuery, searchMode),
    [routes, searchQuery, searchMode],
  );
  const now = Date.now();
  const visibleGroups = groups
    .filter((g) => routeById.has(g.route_id))
    .map((g) => ({ ...g, state: groupState(g, timeout, retention, now) }))
    .filter((g) => g.state !== "expirado");
  const activeCount = visibleGroups
    .filter((g) => g.state === "ativo")
    .reduce((s, g) => s + g.active_contributors, 0);
  const activeBuses = visibleGroups.filter((g) => g.state === "ativo").length;
  const sharing = ["locating", "starting", "active", "reconnecting", "paused"].includes(
    share.status,
  );
  useEffect(() => {
    if (!sharing) setShareExpanded(false);
  }, [sharing]);

  const group = visibleGroups.find((g) => g.id === selectedGroup) ?? null;
  const followedId = selectedGroup ?? (sharing ? (share.start?.group_id ?? null) : null);
  const followedGroup = visibleGroups.find((g) => g.id === followedId) ?? null;
  // Ao seguir um ônibus, a linha dele aparece mesmo sem escolher a linha no filtro.
  const lineRouteId = routeFilter ?? followedGroup?.route_id ?? null;
  const routeDetail = routeById.get(selectedRoute ?? "") ?? null;
  const nearbyRoutes = useMemo(
    () => nearbyPosition ? findNearbyRoutes(routes, nearbyPosition) : [],
    [routes, nearbyPosition],
  );
  const nearbyRouteIds = useMemo(() => nearbyRoutes.map((r) => r.id), [nearbyRoutes]);
  const highlightedRoute = routeById.get(lineRouteId ?? nameTip ?? "");

  const locate = () => {
    setLocMsg(null);
    if (!("geolocation" in navigator)) return setLocMsg("Este navegador não oferece localização.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const pos: LatLng = [p.coords.latitude, p.coords.longitude];
        setUserPos(pos);
        setLocating(false);
        setNearbyPosition(pos);
        setBalloonRouteId(null);
        setRouteFilter(null);
        setNameTip(null);
        setSelectedGroup(null);
        setSelectedRoute(null);
        setSearchOpen(false);
        setFocus({ pos, zoom: 16, key: Date.now() });
      },
      (e) => {
        setLocating(false);
        setLocMsg(
          e.code === 1
            ? "Permissão de localização negada."
            : "Não foi possível obter sua localização.",
        );
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const openShare = (route: string | null, grp: string | null) => {
    setShareCtx({ route, group: grp });
    setShareOpen(true);
  };

  const confirmShare = async (routeId: string, target: string | null) => {
    const r = await share.begin(routeId, target);
    if (r) {
      setShareOpen(false);
      setRouteFilter(routeId);
      setNameTip(routeId);
      setSelectedRoute(null);
      setSelectedGroup(null);
    }
  };

  const selectRoute = (routeId: string, toggleOff = false) => {
    setBalloonRouteId(null);
    if (toggleOff && routeFilter === routeId) {
      setRouteFilter(null);
      setNameTip(null);
      setSelectedGroup(null);
      return;
    }
    setRouteFilter(routeId);
    setNameTip(routeId);
    setSelectedRoute(null);
    const bus = visibleGroups.find((g) => g.route_id === routeId && g.state === "ativo");
    if (bus) {
      setSelectedGroup(bus.id);
      setSelectedRoute(null);
    } else {
      setSelectedGroup(null);
      setFitRoute({ id: routeId, key: Date.now() });
    }
  };

  const searchPlaceholder: Record<SearchFilterMode, string> = {
    all: "Buscar por nome, número ou operador…",
    name: "Buscar pelo nome da linha…",
    code: "Buscar pelo número da linha…",
    operator: "Buscar pelo nome do operador…",
  };

  const searchModes: { id: SearchFilterMode; label: string }[] = [
    { id: "all", label: "Todos" },
    { id: "name", label: "Nome" },
    { id: "code", label: "Número" },
    { id: "operator", label: "Operador" },
  ];

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden">
      <ClientOnly fallback={<div className="absolute inset-0 bg-muted" />}>
        <Suspense fallback={<div className="absolute inset-0 bg-muted" />}>
          <BusMap
            routes={routes}
            groups={visibleGroups.map((g) => {
              const r = routeById.get(g.route_id)!;
              let lat = g.lat;
              let lng = g.lng;
              // Display-only: snap the marker onto the route line when close enough,
              // so GPS drift doesn't show the bus off the road.
              if (isLatLngArray(r.geometry) && r.geometry.length >= 2) {
                const s = snapToPath([g.lat, g.lng], r.geometry);
                if (haversine([g.lat, g.lng], s) <= 250) {
                  lat = s[0];
                  lng = s[1];
                }
              }
              return { ...g, lat, lng, code: r.code, color: r.color };
            })}
            selectedRouteId={routeFilter}
            nearbyRouteIds={nearbyRouteIds}
            sharing={sharing}
            balloonRouteId={balloonRouteId}
            userPos={userPos}
            focus={focus}
            fitRoute={fitRoute}
            followId={followedId}
            lineRouteId={lineRouteId}
            insets={{ top: headerH, bottom: sheetH }}
            onSelectGroup={(id) => {
              setBalloonRouteId(null);
              setSelectedGroup(id);
              setSelectedRoute(null);
              const selected = visibleGroups.find((g) => g.id === id);
              if (selected) {
                setRouteFilter(selected.route_id);
                setNameTip(selected.route_id);
              }
            }}
            onSelectRoute={(id, fromBalloon) => {
              setBalloonRouteId(fromBalloon ? id : null);
              setRouteFilter(id);
              setNameTip(id);
              setSelectedRoute(id);
              setSelectedGroup(null);
            }}
          />
        </Suspense>
      </ClientOnly>

      {/* Top bar */}
      <header
        ref={headerRef}
        className="pointer-events-none absolute inset-x-0 top-0 z-[550] space-y-2 p-3"
        style={{ background: "var(--gradient-header)" }}
      >
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-3xl bg-card/95 px-3 py-2.5 shadow-[var(--shadow-pop)] backdrop-blur">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground">
            <Bus className="size-5" />
          </span>
          <div className="min-w-0 leading-tight">
            <h1 className="text-base font-bold">Bus AP</h1>
            <span
              className={`flex items-center gap-1 text-[11px] ${live === "online" ? "text-live" : "text-muted-foreground"}`}
            >
              <Radio className="size-3 shrink-0" />{" "}
              {live === "online" ? "ao vivo" : live === "connecting" ? "conectando" : "offline"}
            </span>
          </div>
          <p className="min-w-0 flex-1 truncate text-center text-xs text-muted-foreground sm:text-sm">
            Posições colaborativas
          </p>
          <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            size="icon"
            variant={searchOpen ? "default" : "ghost"}
            className="rounded-lg"
            onClick={() => {
              setSearchOpen((prev) => {
                if (prev) setSearchQuery("");
                return !prev;
              });
            }}
            aria-label={searchOpen ? "Fechar busca" : "Buscar linha"}
            title={searchOpen ? "Fechar busca" : "Buscar linha"}
            aria-expanded={searchOpen}
          >
            {searchOpen ? <X /> : <Search />}
          </Button>
          <Button
            asChild
            size="icon"
            variant="ghost"
            className="rounded-lg"
            aria-label={user ? "Meu perfil" : "Entrar"}
            title={user ? "Meu perfil" : "Entrar"}
          >
            <Link to={user ? "/perfil" : "/auth"}>
              <User />
            </Link>
          </Button>
          {showAdminNavigation(user, isAdmin) && <Button
            asChild
            size="icon"
            variant="ghost"
            className="rounded-lg text-primary"
            aria-label="Administração"
            title="Administração"
          >
            <Link to="/admin">
              <Settings />
            </Link>
          </Button>}
          </div>
        </div>
        {searchOpen && (
          <div className="pointer-events-auto space-y-2 rounded-2xl bg-card/95 p-2.5 shadow-[var(--shadow-pop)] backdrop-blur">
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
              <Input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={searchPlaceholder[searchMode]}
                className="h-9 rounded-xl bg-background pl-9 pr-8 text-sm"
                aria-label="Campo de busca de linhas"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    searchInputRef.current?.focus();
                  }}
                  className="absolute right-2 rounded-full p-1 text-muted-foreground hover:text-foreground"
                  aria-label="Limpar busca"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            <div
              role="group"
              aria-label="Filtrar busca por"
              className="flex flex-wrap items-center gap-1.5"
            >
              {searchModes.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={searchMode === m.id}
                  onClick={() => setSearchMode(m.id)}
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                    searchMode === m.id
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {searchQuery.trim().length > 0 && (
              <div className="max-h-56 space-y-1 overflow-y-auto pt-1">
                {filteredRoutes.length === 0 ? (
                  <p className="px-2 py-2 text-xs text-muted-foreground">
                    Nenhuma linha encontrada para “{searchQuery.trim()}”.
                  </p>
                ) : (
                  filteredRoutes.map((r) => {
                    const activeOnRoute = visibleGroups.filter(
                      (g) => g.route_id === r.id && g.state === "ativo",
                    ).length;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          selectRoute(r.id);
                          setSearchOpen(false);
                          setSearchQuery("");
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition hover:bg-muted"
                      >
                        <span
                          className="grid h-7 min-w-10 shrink-0 place-items-center rounded-lg px-1.5 text-xs font-bold text-primary-foreground"
                          style={{ background: r.color }}
                        >
                          {r.code}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-foreground">
                            {r.name}
                          </p>
                          {r.description && (
                            <p className="truncate text-[11px] text-muted-foreground">
                              {r.description}
                            </p>
                          )}
                        </div>
                        {activeOnRoute > 0 && (
                          <span className="shrink-0 rounded-full bg-live/15 px-2 py-0.5 text-[10px] font-semibold text-live">
                            {activeOnRoute} ativo{activeOnRoute > 1 ? "s" : ""}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        )}
        {!searchOpen && routes.length > 0 && (
          <div className="pointer-events-auto -mx-3 flex gap-2 overflow-x-auto px-3 pb-1">
            <Chip
              active={!routeFilter}
              onClick={() => {
                setRouteFilter(null);
                setNameTip(null);
                setNearbyPosition(null);
                setSelectedGroup(null);
                setSelectedRoute(null);
              }}
            >
              Todas
            </Chip>
            {(nearbyPosition ? nearbyRoutes : routes).map((r) => (
              <Chip
                key={r.id}
                active={routeFilter === r.id}
                color={r.color}
                onClick={() => selectRoute(r.id, true)}
              >
                {r.code}{nearbyPosition ? ` · ${r.name}` : ""}
              </Chip>
            ))}
          </div>
        )}
        {!searchOpen && nearbyPosition && (
          <p role="status" className="mx-auto w-fit max-w-full rounded-full bg-card/95 px-3 py-1 text-xs font-semibold text-primary">
            {loading ? "Buscando linhas próximas…" : nearbyRoutes.length
              ? `${nearbyRoutes.length} linha${nearbyRoutes.length > 1 ? "s" : ""} a até 300 m de você`
              : "Nenhuma linha a até 300 m da sua localização"}
          </p>
        )}
        {!searchOpen && highlightedRoute && (
          <div role="status" aria-label="Linha selecionada" className="selected-route-name pointer-events-auto mx-auto flex w-fit max-w-full items-center gap-2 rounded-full border-2 border-primary bg-card px-4 py-2 text-base font-bold leading-snug text-foreground shadow-[var(--shadow-pop)]">
            <span aria-hidden="true" className="selected-route-light size-2.5 shrink-0 rounded-full bg-live" />
            <span className="min-w-0 break-words">{highlightedRoute.code} · {highlightedRoute.name}</span>
          </div>
        )}
      </header>

      {/* Bottom sheet */}
      <section ref={sheetRef} className="absolute inset-x-0 bottom-0 z-[500] mx-auto max-w-lg p-3">
        <div
          className={`rounded-3xl bg-card shadow-[var(--shadow-sheet)] ${!sharing && group ? "space-y-2 p-3" : "space-y-3 p-4"}`}
        >
          {sharing ? (
            shareExpanded ? (
              <>
                <button
                  type="button"
                  onClick={() => setShareExpanded(false)}
                  className="mx-auto flex items-center gap-1 rounded-full px-3 py-0.5 text-xs font-medium text-muted-foreground"
                  aria-label="Recolher detalhes"
                >
                  <ChevronDown className="size-4" /> Recolher detalhes
                </button>
                <SharePanel share={share} timeout={timeout} />
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setShareExpanded(true)}
                  className="mx-auto flex items-center gap-1 rounded-full px-3 py-0.5 text-xs font-medium text-muted-foreground"
                  aria-label="Abrir detalhes do compartilhamento"
                >
                  <ChevronUp className="size-4" /> Detalhes
                </button>
                <Button
                  variant="destructive"
                  className="h-11 w-full rounded-xl text-base"
                  onClick={share.stop}
                >
                  <Square /> Parar de compartilhar
                </Button>
              </>
            )
          ) : group ? (
            <GroupPanel
              key={group.id}
              group={group}
              route={routeById.get(group.route_id)!}
              timeout={timeout}
              max={settings["max_contributors"] ?? 5}
              onClose={() => setSelectedGroup(null)}
              onHelp={() => openShare(group.route_id, group.id)}
            />
          ) : routeDetail ? (
            <div className="space-y-2">
              <div className="flex items-start gap-3">
                <span
                  className="grid h-10 min-w-10 place-items-center rounded-xl px-2 text-sm font-bold text-primary-foreground"
                  style={{ background: routeDetail.color }}
                >
                  {routeDetail.code}
                </span>
                <div className="flex-1">
                  <h2 className="font-bold">{routeDetail.name}</h2>
                  <p className="text-xs text-muted-foreground">
                    {routeDetail.origin_label || "Origem"} → {routeDetail.dest_label || "Destino"} ·{" "}
                    {formatDistance(routeDetail.distance_m)} · sentido {routeDetail.direction}
                  </p>
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => setSelectedRoute(null)}
                  aria-label="Fechar"
                >
                  <X />
                </Button>
              </div>
              {routeDetail.description && (
                <p className="text-sm text-muted-foreground">{routeDetail.description}</p>
              )}
              <Button
                variant="bus"
                className="w-full"
                onClick={() => openShare(routeDetail.id, null)}
              >
                Estou nesta linha — compartilhar
              </Button>
            </div>
          ) : collapsed ? (
              <>
                <button
                  type="button"
                  onClick={() => setCollapsed(false)}
                  className="mx-auto flex items-center gap-1 rounded-full px-3 py-0.5 text-xs font-medium text-muted-foreground"
                  aria-label="Abrir painel"
                >
                  <ChevronUp className="size-4" /> Abrir painel
                </button>
              </>
            ) : (
            <>
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                className="mx-auto -mt-2 flex items-center rounded-full px-3 text-muted-foreground"
                aria-label="Recolher painel"
              >
                <ChevronDown className="size-5" />
              </button>
              {share.status === "ended" && <EndSummary share={share} signedIn={!!user} />}
              <div className="grid grid-cols-3 gap-2 text-center">
                <Stat n={routes.length} label="rotas" />
                <Stat n={activeBuses} label="ônibus ativos" />
                <Stat n={activeCount} label="compartilhando" />
              </div>
              {error ? (
                <p className="text-sm text-destructive">
                  Não foi possível carregar os dados: {friendlyError(error)}
                </p>
              ) : loading ? (
                <p className="text-sm text-muted-foreground">Carregando rotas…</p>
              ) : routes.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Ainda não há rotas publicadas. Volte em breve.
                </p>
              ) : visibleGroups.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhum <b>passageiro</b> ou <b>motorista</b> está compartilhando agora. Está em um ônibus? Seja o primeiro!
                </p>
              ) : null}
              {locMsg && <p className="text-xs text-destructive">{locMsg}</p>}
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  className="size-11 rounded-xl"
                  onClick={locate}
                  disabled={locating}
                  aria-busy={locating}
                  aria-label="Centralizar na minha localização"
                >
                  <LocateFixed />
                </Button>
                <Button
                  variant="bus"
                  className="h-11 flex-1 rounded-xl text-base"
                  disabled={routes.length === 0}
                  onClick={() => {
                    setCollapsed(true);
                    openShare(routeFilter, null);
                  }}
                >
                  <Crosshair /> Estou no ônibus
                </Button>
              </div>
              <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <Info className="size-3" /> Dados enviados voluntariamente por passageiros e motoristas. {" "}
                <Link to="/privacidade" className="underline">
                  Privacidade
                </Link>
              </p>
            </>
          )}
          {/* Anúncio fixo (um só espaço, não remonta ao trocar de painel) */}
          <AdSlot />
        </div>
      </section>

      <ShareFlow
        key={`${shareCtx.route}-${shareCtx.group}-${shareOpen}`}
        open={shareOpen}
        onOpenChange={setShareOpen}
        routes={routes}
        groups={groups}
        settings={settings}
        initialRouteId={shareCtx.route}
        targetGroupId={shareCtx.group}
        signedIn={!!user}
        onConfirm={(r, g) => {
          setShareCtx((c) => ({ ...c, route: r }));
          confirmShare(r, g);
        }}
        busy={share.status === "locating" || share.status === "starting"}
      />
      {shareOpen && share.status === "error" && share.message && (
        <div className="fixed inset-x-3 top-3 z-[2000] mx-auto max-w-md rounded-xl bg-destructive p-3 text-sm text-destructive-foreground">
          {share.message}
        </div>
      )}
    </div>
  );
}

function Chip({
  children,
  active,
  color,
  onClick,
}: {
  children: React.ReactNode;
  active: boolean;
  color?: string;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      aria-pressed={active}
      onClick={onClick}
      className={`flex h-auto max-w-[85vw] shrink-0 items-center gap-1.5 whitespace-normal rounded-full border px-3 py-1.5 text-xs font-semibold shadow-sm transition ${
        active ? "border-primary bg-primary text-primary-foreground" : "bg-card/95 text-foreground"
      }`}
    >
      {color && <span className="size-2.5 rounded-full" style={{ background: color }} />}
      {children}
    </Button>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <div className="rounded-xl bg-muted py-2">
      <div className="font-display text-xl font-bold">{n}</div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  );
}

function GroupPanel({
  group,
  route,
  timeout,
  max,
  onClose,
  onHelp,
}: {
  group: BusGroup & { state: string };
  route: { code: string; name: string; color: string };
  timeout: number;
  max: number;
  onClose: () => void;
  onHelp: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const live = group.state === "ativo";
  const ageS = (Date.now() - new Date(group.last_update).getTime()) / 1000;
  const freshTone = ageS <= timeout / 2 ? "good" : ageS <= timeout ? "mid" : "bad";
  const signalTone = !live
    ? "bad"
    : group.signal === "bom"
      ? "good"
      : group.signal === "moderado"
        ? "mid"
        : "bad";
  const confTone = !live
    ? "neutral"
    : group.confidence === "alta"
      ? "good"
      : group.confidence === "media"
        ? "mid"
        : "bad";
  const toneText = {
    good: "text-live",
    mid: "text-warn",
    bad: "text-destructive",
    neutral: "text-muted-foreground",
  } as const;
  const helpLabel = live
    ? group.active_contributors < max
      ? "Estou neste ônibus — contribuir"
      : null
    : "Ajudar a atualizar esta localização";
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span
          className="grid h-8 min-w-8 place-items-center rounded-lg px-2 text-xs font-bold text-primary-foreground"
          style={{ background: route.color }}
        >
          {route.code}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-bold leading-tight">{route.name}</h2>
          <p className={`truncate text-xs font-semibold ${live ? "text-live" : "text-muted-foreground"}`}>
            {live
              ? `Ativo · ${group.active_contributors} de ${max} colaboradores`
              : `Desatualizado · última posição ${formatAge(group.last_update)} (${new Date(group.last_update).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })})`}
          </p>
        </div>
        <Button size="icon" variant="ghost" className="size-8" onClick={onClose} aria-label="Fechar">
          <X />
        </Button>
      </div>
      {expanded ? (
        <IndicatorGrid
          experience={{
            label: "Experiência",
            value: live ? levelLabel(group.top_level) : "—",
            hint: "Nível não garante a precisão da posição.",
          }}
          freshness={{ label: "Atualidade", value: formatAge(group.last_update), tone: freshTone }}
          signal={{
            label: "Sinal",
            value: live ? `${group.signal} · ±${Math.round(group.accuracy_m)} m` : "sem sinal",
            tone: signalTone,
            hint:
              live && group.divergence_m > 50
                ? `Colaboradores divergem ${Math.round(group.divergence_m)} m — posição incerta.`
                : undefined,
          }}
          validation={{
            label: "Validação",
            value: live ? `confiança ${group.confidence}` : "aguardando dados",
            tone: confTone,
            hint: "Área, precisão e velocidade verificadas no servidor.",
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold">
          <span className={`inline-flex items-center gap-1 ${toneText[freshTone]}`}>
            <Clock className="size-3.5" /> {formatAge(group.last_update)}
          </span>
          <span className={`inline-flex items-center gap-1 ${toneText[signalTone]}`}>
            <Signal className="size-3.5" />
            {live ? `${group.signal} · ±${Math.round(group.accuracy_m)} m` : "sem sinal"}
          </span>
          <span className={`inline-flex items-center gap-1 ${toneText[confTone]}`}>
            <ShieldCheck className="size-3.5" />
            {live ? `confiança ${group.confidence}` : "aguardando dados"}
          </span>
        </div>
      )}
      <div className="flex items-center gap-2">
        {helpLabel ? (
          <Button variant="bus" className="h-10 flex-1 text-sm" onClick={onHelp}>
            {helpLabel}
          </Button>
        ) : (
          <p className="flex-1 text-xs text-muted-foreground">
            Este ônibus já tem o máximo de colaboradores.
          </p>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="h-10 shrink-0 px-2 text-xs text-muted-foreground"
          onClick={() => setExpanded((v) => !v)}
          aria-label={expanded ? "Recolher detalhes" : "Ver detalhes"}
        >
          {expanded ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
          Detalhes
        </Button>
      </div>
    </div>
  );
}

/**
 * Anúncio do AdSense. Dentro do app Android (WebView do App Inventor) ele NÃO é exibido: o Google só permite
 * AdSense em WebView com o SDK próprio; no app o anúncio é o banner nativo do AdMob, fora desta página.
 */
function AdSlot() {
  const ref = useRef<HTMLModElement>(null);
  const [inApp, setInApp] = useState<boolean | null>(null);
  useEffect(() => {
    setInApp(getBridge() !== null);
  }, []);
  useEffect(() => {
    if (inApp !== false) return;
    const el = ref.current;
    if (!el || el.dataset["pushed"]) return;
    el.dataset["pushed"] = "1";
    try {
      const w = window as unknown as { adsbygoogle?: unknown[] };
      (w.adsbygoogle = w.adsbygoogle || []).push({});
    } catch {
      // ignora
    }
  }, [inApp]);
  if (inApp !== false) return null;
  return (
    <div className="mt-1 space-y-0.5 pt-1" aria-label="Publicidade">
      <p className="text-center text-[10px] uppercase tracking-wide text-muted-foreground">Publicidade</p>
      <div className="flex min-h-[50px] justify-center overflow-hidden">
        <ins
          ref={ref}
          className="adsbygoogle"
          style={{ display: "inline-block", width: "300px", height: "50px" }}
          data-ad-client="ca-pub-2404280823675572"
          data-ad-slot="0639487540"
        />
      </div>
    </div>
  );
}

function SharePanel({
  share,
  timeout,
}: {
  share: ReturnType<typeof useGpsShare>;
  timeout: number;
}) {
  const ack = share.lastAck ? Math.round((Date.now() - share.lastAck) / 1000) : null;
  const staleAck = ack === null || ack > timeout;
  const resuming = share.resuming && share.status === "active" && staleAck;
  const isActive = share.status === "active" && !staleAck;
  const label =
    resuming
      ? "Retomando atualizações…"
      : share.status === "locating"
      ? "Obtendo sinal do GPS…"
      : share.status === "starting"
        ? "Iniciando sessão…"
        : share.status === "reconnecting"
          ? "Reconectando…"
          : isActive
            ? "Compartilhamento ativo"
            : "Atualizações pausadas";
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <span
          className={`relative grid size-10 place-items-center rounded-full ${isActive ? "bg-live text-live-foreground" : "bg-stale text-stale-foreground"}`}
        >
          <Radio className="size-5" />
        </span>
        <div className="flex-1">
          <h2 className="font-bold">{label}</h2>
          <p className="text-xs text-muted-foreground">
            {resuming
              ? "Aguardando a confirmação do servidor"
              : ack !== null
                ? `Último envio confirmado ${ack}s atrás`
                : "—"}
            {share.accuracy ? ` · precisão ±${Math.round(share.accuracy)} m` : ""}
            {share.contributors ? ` · ${share.contributors} no grupo` : ""}
          </p>
        </div>
      </div>
      {share.start && (
        <p className="rounded-xl bg-muted p-2 text-xs">{MATCH_TEXT[share.start.match]}</p>
      )}

      {share.start?.off_route && (
        <p className="rounded-xl border border-warn/50 p-2 text-xs">
          Você parece estar longe do trajeto desta linha. Confirme se escolheu a linha certa.
        </p>
      )}
      {share.lastReject && (
        <p className="text-xs text-warn">
          Última leitura não aceita:{" "}
          {share.lastReject === "LOW_ACCURACY"
            ? "precisão insuficiente"
            : share.lastReject === "IMPOSSIBLE_SPEED"
              ? "salto de posição improvável"
              : share.lastReject === "OUT_OF_AREA"
                ? "fora da área"
                : share.lastReject}
        </p>
      )}
      {share.backgrounded && (
        <p className="text-xs text-warn">Página em segundo plano: o navegador pode pausar o GPS.</p>
      )}
      {share.message && <p className="text-xs text-destructive">{share.message}</p>}
      <Button
        variant="destructive"
        className="h-11 w-full rounded-xl text-base"
        onClick={share.stop}
      >
        <Square /> Parar de compartilhar
      </Button>
    </div>
  );
}

function EndSummary({
  share,
  signedIn,
}: {
  share: ReturnType<typeof useGpsShare>;
  signedIn: boolean;
}) {
  const r = share.endResult;
  return (
    <div className="flex items-start gap-2 rounded-xl bg-muted p-3 text-xs">
      <div className="flex-1 space-y-1">
        <p className="font-semibold">Compartilhamento encerrado. Obrigado!</p>
        {share.message && <p>{share.message}</p>}
        {r?.validation && (
          <p>
            Validação:{" "}
            <b>
              {r.validation === "valid"
                ? "válida"
                : r.validation === "inconclusive"
                  ? "pendente/inconclusiva (sem pontos, sem punição)"
                  : r.validation === "invalid"
                    ? "não validada"
                    : r.validation}
            </b>
            {r.notes ? ` — ${r.notes}` : ""}
            {r.validation === "valid" &&
              (signedIn ? ` · +${r.xp ?? 0} XP` : " · entre na conta para guardar sua experiência")}
          </p>
        )}
      </div>
      <button onClick={share.reset} aria-label="Fechar">
        <X className="size-4" />
      </button>
    </div>
  );
}
