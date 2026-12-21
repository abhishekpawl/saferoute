import { useCallback, useEffect, useState } from "react";

import { request } from "../api/client";
import { GuardiansMap } from "../components/GuardiansMap";
import { useAuth } from "../context/AuthContext";
import {
  DEFAULT_CENTER,
  GeolocationError,
  getCurrentPosition,
  hasGeolocation,
} from "../lib/geo";
import type { Coordinates, Guardian } from "../types/api";

function demoGuardians(center: Coordinates): Guardian[] {
  return [
    {
      id: "demo-guardian-1",
      user_id: "demo-guardian-user-1",
      name: "Anaya Sharma",
      phone_masked: "91******24",
      rating_average: 4.8,
      rating_count: 31,
      is_verified: true,
      is_active: true,
      lat: center.lat + 0.006,
      lng: center.lng + 0.004,
      distance_km: 0.8,
    },
    {
      id: "demo-guardian-2",
      user_id: "demo-guardian-user-2",
      name: "Rohit Mehta",
      phone_masked: "91******76",
      rating_average: 4.6,
      rating_count: 18,
      is_verified: true,
      is_active: true,
      lat: center.lat - 0.004,
      lng: center.lng + 0.003,
      distance_km: 0.63,
    },
  ];
}

export function GuardiansMapScreen() {
  const { isDemoSession } = useAuth();
  const [center, setCenter] = useState<Coordinates | null>(null);
  const [guardians, setGuardians] = useState<Guardian[]>([]);
  const [loading, setLoading] = useState(true);
  const [backendWarning, setBackendWarning] = useState<string | null>(null);
  const [locationWarning, setLocationWarning] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setBackendWarning(null);
    setLocationWarning(null);

    let nextCenter: Coordinates = DEFAULT_CENTER;
    let hasRealLocation = false;

    try {
      const position = await getCurrentPosition();
      nextCenter = { lat: position.coords.lat, lng: position.coords.lng };
      hasRealLocation = true;
    } catch (error) {
      if (error instanceof GeolocationError) {
        setLocationWarning(
          `${error.message} Showing the map around Varanasi instead. Use "Refresh" after granting permission.`
        );
      } else {
        setLocationWarning(
          "Your location could not be determined. Showing the map around Varanasi instead."
        );
      }
    }

    setCenter(nextCenter);

    if (isDemoSession) {
      setGuardians(demoGuardians(nextCenter));
      setLoading(false);
      return;
    }

    try {
      if (hasRealLocation) {
        await request("/locations/me", {
          method: "POST",
          body: {
            lat: nextCenter.lat,
            lng: nextCenter.lng,
          },
        });
      }

      const query = new URLSearchParams({
        lat: String(nextCenter.lat),
        lng: String(nextCenter.lng),
      });
      const response = await request<Guardian[]>(`/guardians/nearby?${query.toString()}`);
      setGuardians(response);
    } catch {
      setGuardians([]);
      setBackendWarning("Map loaded, but live guardian updates are temporarily unavailable.");
    } finally {
      setLoading(false);
    }
  }, [isDemoSession]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!center) {
    return (
      <div className="loading-state">
        <span className="spinner" aria-hidden="true" />
        <p>Finding nearby verified guardians...</p>
      </div>
    );
  }

  return (
    <div className="screen guardians-screen">
      <div className="map-layout">
        <div className="map-card">
          <GuardiansMap center={center} guardians={guardians} />
        </div>

        <aside className="card map-panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Nearby guardians</h2>
              <p className="panel-subtitle">
                {guardians.length} verified helper{guardians.length === 1 ? "" : "s"} in range
                {isDemoSession ? " \u2022 demo mode" : ""}
              </p>
            </div>
            <button type="button" className="button button-dark button-small" onClick={() => void refresh()}>
              {loading ? "Loading..." : "Refresh"}
            </button>
          </div>

          {locationWarning ? <p className="warning-text">{locationWarning}</p> : null}
          {backendWarning ? <p className="warning-text">{backendWarning}</p> : null}

          {guardians.length === 0 ? (
            <p className="muted-text">
              No active guardians are sharing live location nearby right now.
            </p>
          ) : (
            <ul className="guardian-list">
              {guardians.map((guardian) => (
                <li key={guardian.id} className="guardian-card">
                  <div>
                    <p className="guardian-name">{guardian.name}</p>
                    <p className="guardian-meta">
                      {guardian.phone_masked} &middot; {guardian.distance_km} km away
                    </p>
                  </div>
                  <span className="guardian-rating">{guardian.rating_average.toFixed(1)} ★</span>
                </li>
              ))}
            </ul>
          )}

          {!hasGeolocation() ? (
            <p className="helper-text">
              This browser does not expose geolocation. The map uses a default center.
            </p>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
