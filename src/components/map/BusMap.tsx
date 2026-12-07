import { useEffect, useRef, useState } from "react";
import { Crosshair } from "lucide-react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MACAPA_CENTER, isLatLngArray, type LatLng } from "@/lib/geo";
import type { GroupState } from "@/lib/freshness";

if (typeof window !== "undefined") {
  (window as any).L = L;
}
// @ts-expect-error Import direto do arquivo ESM para contornar o bug de 'this.L' no Vite
import GoogleMutant from "leaflet.gridlayer.googlemutant/src/Leaflet.GoogleMutant.mjs";



const BUS_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/></svg>';

export type MapRoute = { id: string; code: string; color: string; geometry: unknown };
export type MapGroup = {
  id: string;
  route_id: string;
  lat: number;
  lng: number;
  accuracy_m: number;
  state: GroupState;
  code: string;
  color: string;
};

type Props = {
  routes: MapRoute[];
  groups: MapGroup[];
  selectedRouteId: string | null;
  nearbyRouteIds?: string[];
  userPos: LatLng | null;
  focus: { pos: LatLng; zoom: number; key: number } | null;
  followId?: string | null;
  onSelectGroup: (id: string) => void;
  onSelectRoute: (id: string) => void;
  fitRoute?: { id: string; key: number } | null;
  onMapClick?: () => void;
  /** Linha a desenhar mesmo sem filtro de linha (ex.: ao seguir um ônibus). */
  lineRouteId?: string | null;
  /** Áreas cobertas por painéis (px): o mapa centraliza o ônibus na parte visível. */
  insets?: { top: number; bottom: number };
};


function loadGoogleMaps(apiKey: string): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if ((window as any).google?.maps) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const existing = document.getElementById("google-maps-api-script");
    if (existing) {
      if ((window as any).google?.maps) {
        resolve();
      } else {
        existing.addEventListener("load", () => resolve());
        existing.addEventListener("error", reject);
      }
      return;
    }

    const script = document.createElement("script");
    script.id = "google-maps-api-script";
    script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&loading=async`;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = (e) => reject(e);
    document.head.appendChild(script);
  });
}

export default function BusMap({
  routes,
  groups,
  selectedRouteId,
  nearbyRouteIds = [],
  userPos,
  focus,
  followId = null,
  onSelectGroup,
  onSelectRoute,
  fitRoute = null,
  onMapClick,
  lineRouteId = null,
  insets,
}: Props) {
  const topInset = insets?.top ?? 0;
  const bottomInset = insets?.bottom ?? 0;
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const routeLayer = useRef<L.LayerGroup | null>(null);
  const groupLayer = useRef<L.LayerGroup | null>(null);
  const meLayer = useRef<L.LayerGroup | null>(null);
  const [ready, setReady] = useState(false);
  const cb = useRef({ onSelectGroup, onSelectRoute, onMapClick });
  cb.current = { onSelectGroup, onSelectRoute, onMapClick };

    useEffect(() => {
    if (!el.current || map.current) return;

    let isMounted = true;
    const apiKey = import.meta.env["VITE_GOOGLE_MAPS_API_KEY"];

    const initMap = () => {
      if (!isMounted || !el.current || map.current) return;

      const m = L.map(el.current, { zoomControl: false, attributionControl: true }).setView(
        MACAPA_CENTER,
        13,
      );

      const hasGoogle = Boolean((window as any).google?.maps);

      // Se a Google Maps API carregou com sucesso, usa o Google oficial; senão, fallback para OSM
        const street = hasGoogle
        ? new (GoogleMutant as any)({
            type: "roadmap",
            maxZoom: 20,
          }).addTo(m)
        : L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
          }).addTo(m);


          const satellite = hasGoogle
        ? new (GoogleMutant as any)({
            type: "hybrid",
            maxZoom: 20,
          })
        : L.layerGroup([
            L.tileLayer(
              "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
              { maxZoom: 19, maxNativeZoom: 18, attribution: "Imagens &copy; Esri, Maxar, Earthstar Geographics" },
            ),
            L.tileLayer(
              "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
              { maxZoom: 19, maxNativeZoom: 18 },
            ),
          ]);
      

      L.control
        .layers({ Mapa: street, "Satélite": satellite }, undefined, { position: "bottomright" })
        .addTo(m);
      L.control.zoom({ position: "bottomright" }).addTo(m);
      routeLayer.current = L.layerGroup().addTo(m);
      groupLayer.current = L.layerGroup().addTo(m);
      meLayer.current = L.layerGroup().addTo(m);
      m.on("click", () => cb.current.onMapClick?.());
      map.current = m;
      setReady(true);
    };

    if (apiKey) {
      loadGoogleMaps(apiKey)
        .then(() => initMap())
        .catch((err) => {
          console.error("Falha ao carregar Google Maps API, usando fallback OSM:", err);
          initMap();
        });
    } else {
      initMap();
    }

    return () => {
      isMounted = false;
      if (map.current) {
        map.current.remove();
        map.current = null;
      }
    };
  }, []);


  useEffect(() => {
    const layer = routeLayer.current;
    if (!layer) return;
    layer.clearLayers();
    const activeLineId = lineRouteId ?? selectedRouteId;
    routes.forEach((r) => {
      if (r.id !== activeLineId && !nearbyRouteIds.includes(r.id)) return;
      if (!isLatLngArray(r.geometry) || r.geometry.length < 2) return;
      const selected = r.id === activeLineId;
      L.polyline(r.geometry, { color: r.color, weight: selected ? 8 : 5, opacity: selected || !activeLineId ? 0.9 : 0.45, bubblingMouseEvents: false })
        .on("click", () => cb.current.onSelectRoute(r.id))
        .addTo(layer);
    });
  }, [routes, selectedRouteId, lineRouteId, nearbyRouteIds, ready]);

  useEffect(() => {
    const layer = groupLayer.current;
    if (!layer) return;
    layer.clearLayers();
    groups.forEach((g) => {
      if (g.state === "expirado") return;
      if (selectedRouteId && g.route_id !== selectedRouteId) return;
      const live = g.state === "ativo";
      if (live && g.accuracy_m > 0)
        L.circle([g.lat, g.lng], {
          radius: g.accuracy_m,
          color: g.color,
          weight: 1,
          fillOpacity: 0.08,
        }).addTo(layer);
      L.marker([g.lat, g.lng], {
        icon: L.divIcon({
          className: "",
          html: `<div class="bus-marker ${live ? "live" : "stale"}" style="--route:${g.color}">${BUS_SVG}<span class="bus-code">${g.code.slice(0, 4)}</span></div>`,
          iconSize: [36, 36],
          iconAnchor: [18, 18],
        }),
        title: live ? "Posição colaborativa ativa" : "Última posição conhecida (desatualizada)",
      })
        .on("click", () => cb.current.onSelectGroup(g.id))
        .addTo(layer);
    });
  }, [groups, selectedRouteId, ready]);

  useEffect(() => {
    const layer = meLayer.current;
    if (!layer) return;
    layer.clearLayers();
    if (userPos)
      L.marker(userPos, {
        icon: L.divIcon({
          className: "",
          html: '<div class="me-marker"></div>',
          iconSize: [16, 16],
        }),
      }).addTo(layer);
  }, [userPos, ready]);

  useEffect(() => {
    const m = map.current;
    if (!focus || !m) return;
    const point = m.project(focus.pos, focus.zoom);
    const offset = Math.max(-m.getSize().y / 3, Math.min(m.getSize().y / 3, (bottomInset - topInset) / 2));
    m.flyTo(m.unproject(L.point(point.x, point.y + offset), focus.zoom), focus.zoom, { duration: 0.8 });
    // Insets position the requested focus once, without re-centering after selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, ready]);

  useEffect(() => {
    if (!fitRoute || !map.current) return;
    const r = routes.find((x) => x.id === fitRoute.id);
    if (r && isLatLngArray(r.geometry) && r.geometry.length >= 2)
      map.current.flyToBounds(
        L.latLngBounds(r.geometry),
        insets
          ? {
              paddingTopLeft: [40, topInset + 16],
              paddingBottomRight: [40, bottomInset + 16],
              duration: 0.8,
            }
          : { padding: [40, 140], duration: 0.8 },
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitRoute, ready]);

  // Follow mode: keep the followed bus centered; a user drag pauses it.
  const [paused, setPaused] = useState(false);
  const followed = followId ? groups.find((g) => g.id === followId) ?? null : null;
  useEffect(() => setPaused(false), [followId]);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const onDrag = () => setPaused(true);
    m.on("dragstart", onDrag);
    return () => {
      m.off("dragstart", onDrag);
    };
  }, [ready]);
  const lat = followed?.lat;
  const lng = followed?.lng;
  // Deslocamento vertical para o ônibus ficar na parte visível (entre o topo e o painel de baixo).
  const offsetY = Math.round((bottomInset - topInset) / 2);
  useEffect(() => {
    const m = map.current;
    if (!m || paused || lat == null || lng == null) return;
    const zoom = Math.max(m.getZoom(), 16);
    const limit = m.getSize().y / 3;
    const dy = Math.max(-limit, Math.min(limit, offsetY));
    const p = m.project([lat, lng], zoom);
    const target = m.unproject(L.point(p.x, p.y + dy), zoom);
    if (zoom !== m.getZoom()) m.setView(target, zoom, { animate: true });
    else m.panTo(target, { animate: true, duration: 0.8 });
  }, [lat, lng, paused, offsetY, ready]);

  const lineId = lineRouteId ?? selectedRouteId;
  const lineRoute = lineId ? routes.find((x) => x.id === lineId) : undefined;
  const lineGeometry =
    lineRoute && isLatLngArray(lineRoute.geometry) && lineRoute.geometry.length >= 2
      ? lineRoute.geometry
      : null;
  const showWholeRoute = () => {
    const m = map.current;
    if (!m || !lineGeometry) return;
    setPaused(true);
    m.flyToBounds(L.latLngBounds(lineGeometry), {
      paddingTopLeft: [40, topInset + 16],
      paddingBottomRight: [40, bottomInset + 16],
      duration: 0.8,
    });
  };

  return (
    <>
      <div ref={el} className="absolute inset-0 z-0" aria-label="Mapa de Macapá" />
      {followed && paused && (
        <button
          type="button"
          onClick={() => setPaused(false)}
          style={{ top: topInset + 8 }}
          className="absolute left-1/2 z-[500] flex -translate-x-1/2 items-center gap-2 rounded-full border border-primary bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-lg"
        >
          <Crosshair className="size-4" /> Seguir ônibus {followed.code}
        </button>
      )}
      {followed && !paused && (
        <div style={{ top: topInset + 8 }} className="absolute left-1/2 z-[500] flex -translate-x-1/2 items-center gap-2">
          <span className="pointer-events-none rounded-full bg-card/95 px-3 py-1 text-xs font-semibold text-foreground shadow">
            Seguindo ônibus {followed.code}
          </span>
          {lineGeometry && (
            <button
              type="button"
              onClick={showWholeRoute}
              className="rounded-full bg-card/95 px-3 py-1 text-xs font-semibold text-primary shadow"
            >
              Ver linha toda
            </button>
          )}
        </div>
      )}
    </>
  );
}
