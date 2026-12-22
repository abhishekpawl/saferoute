import { useEffect, useState } from "react";

import { request } from "../api/client";
import { appConfig } from "../config";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../hooks/useRealtime";
import { DEFAULT_CENTER, getCurrentPosition } from "../lib/geo";
import type { RealtimeEvent, SOSResponse } from "../types/api";

const TRACKING_INTERVAL_MS = 10000;

function describeEvent(event: RealtimeEvent): { title: string; detail: string } {
  const payload = event.payload ?? {};
  if (event.type === "sos:trigger") {
    const traveler = typeof payload.traveler_name === "string" ? payload.traveler_name : "A traveler";
    const message = typeof payload.message === "string" && payload.message ? payload.message : "";
    const status = typeof payload.status === "string" ? payload.status.toLowerCase() : "open";
    return {
      title: "SOS alert",
      detail: `${traveler} needs help (${status}).${message ? ` Message: ${message}` : ""}`,
    };
  }
  if (event.type === "sos:accepted") {
    const count = typeof payload.notified_guardians === "number" ? payload.notified_guardians : 0;
    return {
      title: "SOS sent",
      detail: `Alert dispatched to ${count} nearby guardian${count === 1 ? "" : "s"}.`,
    };
  }
  if (event.type === "error") {
    const message = typeof payload.message === "string" ? payload.message : "Something went wrong.";
    return { title: "Connection notice", detail: message };
  }
  return {
    title: event.type.replace(/[:_]/g, " "),
    detail: "Activity update received.",
  };
}

export function SafetyScreen() {
  const { token, user, isDemoSession } = useAuth();
  const { connected, events, send } = useRealtime(token);
  const [trackingEnabled, setTrackingEnabled] = useState(false);
  const [trackingMessage, setTrackingMessage] = useState<string | null>(null);
  const [sosMessage, setSosMessage] = useState("");
  const [lastSos, setLastSos] = useState<SOSResponse | null>(null);
  const [sosArmed, setSosArmed] = useState(false);
  const [sosBusy, setSosBusy] = useState(false);
  const [sosStatus, setSosStatus] = useState<string | null>(null);
  const [sosError, setSosError] = useState<string | null>(null);

  useEffect(() => {
    if (!sosArmed) {
      return;
    }
    const timeout = window.setTimeout(() => setSosArmed(false), 6000);
    return () => window.clearTimeout(timeout);
  }, [sosArmed]);

  useEffect(() => {
    if (!trackingEnabled) {
      return;
    }

    const pushLocation = async () => {
      try {
        const position = await getCurrentPosition();
        const payload = {
          lat: position.coords.lat,
          lng: position.coords.lng,
          accuracy_meters: position.coords.accuracy_meters,
          heading: position.coords.heading,
          speed_mps: position.coords.speed_mps,
        };

        if (isDemoSession) {
          return;
        }

        send({ type: "location:update", payload });
        await request("/locations/me", { method: "POST", body: payload });
      } catch {
        // Geolocation can transiently fail; the next tick retries.
      }
    };

    void pushLocation();
    const interval = window.setInterval(() => {
      void pushLocation();
    }, TRACKING_INTERVAL_MS);

    return () => window.clearInterval(interval);
  }, [isDemoSession, send, trackingEnabled]);

  async function handleToggleTracking() {
    if (trackingEnabled) {
      setTrackingEnabled(false);
      setTrackingMessage(null);
      return;
    }

    if (isDemoSession) {
      setTrackingEnabled(true);
      setTrackingMessage("Demo mode is active: simulated tracking only, nothing is sent to the API.");
      return;
    }

    try {
      await getCurrentPosition();
      setTrackingEnabled(true);
      setTrackingMessage(null);
    } catch (error) {
      setTrackingMessage(error instanceof Error ? error.message : "Location is unavailable.");
    }
  }

  async function triggerSos() {
    if (!sosArmed) {
      setSosArmed(true);
      setSosStatus(null);
      setSosError(null);
      return;
    }

    setSosArmed(false);
    setSosBusy(true);
    setSosError(null);
    setSosStatus(null);

    try {
      let coords = DEFAULT_CENTER;
      try {
        const position = await getCurrentPosition({ enableHighAccuracy: true, timeout: 10000 });
        coords = { lat: position.coords.lat, lng: position.coords.lng };
      } catch (error) {
        if (!isDemoSession) {
          throw error;
        }
      }

      if (isDemoSession) {
        setLastSos({
          id: `demo-sos-${Date.now()}`,
          traveler_id: user?.id ?? "demo-user",
          lat: coords.lat,
          lng: coords.lng,
          message: sosMessage || undefined,
          status: "OPEN",
          created_at: new Date().toISOString(),
          notified_guardians: appConfig.demo.sosNotifiedGuardians,
        });
        setSosStatus("Demo SOS sent. This is a demo alert; no real backend notification was sent.");
        return;
      }

      const data = await request<SOSResponse>("/sos/trigger", {
        method: "POST",
        body: {
          lat: coords.lat,
          lng: coords.lng,
          message: sosMessage || undefined,
        },
      });
      setLastSos(data);
      setSosStatus(`SOS sent. Alert dispatched to ${data.notified_guardians} nearby guardians.`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : null;
      setSosError(
        `SOS failed. Confirm the backend, Redis, and your location permission are available.${
          detail ? ` (${detail})` : ""
        }`
      );
    } finally {
      setSosBusy(false);
    }
  }

  return (
    <div className="screen">
      <section className="hero hero-ink">
        <p className="hero-eyebrow">Realtime safety</p>
        <h1 className="hero-title">Stay visible. Escalate instantly.</h1>
        <p className="hero-subtitle">
          Live tracking uses Redis-backed location updates and the WebSocket channel keeps SOS
          acknowledgements fast.
        </p>
      </section>

      <div className="safety-grid">
        <section className="card">
          <div className="row-between">
            <div>
              <h2 className="card-title">Live tracking</h2>
              <p className="card-subtitle">
                Share your movement every 10 seconds while this page is open.
              </p>
            </div>
            <label className="switch">
              <input
                type="checkbox"
                checked={trackingEnabled}
                onChange={() => void handleToggleTracking()}
                aria-label="Toggle live tracking"
              />
              <span className="switch-track" aria-hidden="true" />
            </label>
          </div>
          <p className="meta-text">
            {isDemoSession
              ? "Simulated in demo mode"
              : connected
                ? "Live updates connected"
                : "Connecting live updates..."}
          </p>
          {trackingMessage ? <p className="warning-text">{trackingMessage}</p> : null}
        </section>

        <section className="card card-danger">
          <h2 className="card-title-danger">SOS trigger</h2>
          <p className="card-subtitle-danger">
            The alert creates a persistent event and notifies verified guardians nearby.
          </p>
          <textarea
            className="textarea sos-input"
            value={sosMessage}
            onChange={(event) => setSosMessage(event.target.value)}
            placeholder="Optional distress message"
            aria-label="Optional distress message"
          />
          <button
            type="button"
            className={`button sos-button ${sosArmed ? "sos-button-armed" : ""}`}
            onClick={() => void triggerSos()}
            disabled={sosBusy}
          >
            {sosBusy ? "Sending SOS..." : sosArmed ? "Tap again to confirm SOS" : "Trigger SOS"}
          </button>
          {sosStatus ? <p className="meta-text">{sosStatus}</p> : null}
          {sosError ? (
            <p className="error-text" role="alert">
              {sosError}
            </p>
          ) : null}
          {lastSos ? (
            <p className="meta-text">
              Last alert: {lastSos.status} at {new Date(lastSos.created_at).toLocaleTimeString()} (
              {lastSos.notified_guardians} guardian{lastSos.notified_guardians === 1 ? "" : "s"}{" "}
              notified)
            </p>
          ) : null}
        </section>

        <section className="card">
          <h2 className="card-title">Activity feed</h2>
          <p className="card-subtitle">Recent safety activity for {user?.name ?? "you"}.</p>
          <div className="feed">
            {isDemoSession ? (
              <p className="meta-text">
                Demo mode is active. Realtime events are bypassed for quick UI testing.
              </p>
            ) : events.length === 0 ? (
              <p className="meta-text">No events received yet.</p>
            ) : (
              events.map((event, index) => {
                const described = describeEvent(event);
                return (
                  <div key={`${event.type}-${index}`} className="feed-item">
                    <p className="feed-type">{described.title}</p>
                    <p className="feed-payload">{described.detail}</p>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
