import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

import type { Coordinates, Guardian } from "../types/api";

type Props = {
  center: Coordinates;
  guardians: Guardian[];
  showTraveler?: boolean;
};

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const guardianIcon = L.divIcon({
  className: "guardian-marker",
  html: '<span class="guardian-marker-dot"></span>',
  iconSize: [20, 20],
  iconAnchor: [10, 10],
  popupAnchor: [0, -10],
});

export function GuardiansMap({ center, guardians, showTraveler = true }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerGroupRef = useRef<L.LayerGroup | null>(null);
  const travelerRef = useRef<L.CircleMarker | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) {
      return;
    }

    const map = L.map(container, {
      center: [center.lat, center.lng],
      zoom: 14,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    }).addTo(map);

    markerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      markerGroupRef.current = null;
      travelerRef.current = null;
    };
    // The map is created once; later center/guardian changes are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    mapRef.current?.setView([center.lat, center.lng], 14, { animate: true });
  }, [center.lat, center.lng]);

  useEffect(() => {
    const map = mapRef.current;
    const group = markerGroupRef.current;
    if (!map || !group) {
      return;
    }

    group.clearLayers();

    for (const guardian of guardians) {
      L.marker([guardian.lat, guardian.lng], { icon: guardianIcon, title: guardian.name })
        .bindPopup(
          `<strong>${escapeHtml(guardian.name)}</strong><br/>${escapeHtml(
            String(guardian.distance_km)
          )} km away &middot; ${guardian.rating_average.toFixed(1)} &#9733;`
        )
        .addTo(group);
    }

    if (showTraveler) {
      if (travelerRef.current) {
        travelerRef.current.setLatLng([center.lat, center.lng]);
      } else {
        travelerRef.current = L.circleMarker([center.lat, center.lng], {
          radius: 7,
          color: "#FFFFFF",
          weight: 2,
          fillColor: "#18181B",
          fillOpacity: 1,
        })
          .addTo(map)
          .bindTooltip("You", { permanent: false });
      }
    }
  }, [center.lat, center.lng, guardians, showTraveler]);

  return (
    <div
      ref={containerRef}
      className="map-canvas"
      role="application"
      aria-label="Map showing your location and nearby verified guardians"
    />
  );
}
