import { appConfig } from "../config";
import type { Coordinates } from "../types/api";

export type BrowserPosition = {
  coords: {
    lat: number;
    lng: number;
    accuracy_meters: number | null;
    heading: number | null;
    speed_mps: number | null;
  };
};

export class GeolocationError extends Error {
  readonly reason: "unsupported" | "denied" | "unavailable" | "timeout";

  constructor(message: string, reason: GeolocationError["reason"]) {
    super(message);
    this.name = "GeolocationError";
    this.reason = reason;
  }
}

export function getCurrentPosition(options?: PositionOptions): Promise<BrowserPosition> {
  if (!("geolocation" in navigator)) {
    return Promise.reject(
      new GeolocationError("This browser does not support geolocation.", "unsupported")
    );
  }

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          coords: {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracy_meters: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null,
            heading: Number.isFinite(position.coords.heading) ? position.coords.heading : null,
            speed_mps: Number.isFinite(position.coords.speed) ? position.coords.speed : null,
          },
        });
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) {
          reject(
            new GeolocationError(
              "Location permission was denied. Enable it in your browser to use this feature.",
              "denied"
            )
          );
          return;
        }
        if (error.code === error.TIMEOUT) {
          reject(new GeolocationError("Location lookup timed out. Try again.", "timeout"));
          return;
        }
        reject(new GeolocationError("Your location could not be determined right now.", "unavailable"));
      },
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 30000, ...options }
    );
  });
}

export function hasGeolocation() {
  return typeof navigator !== "undefined" && "geolocation" in navigator;
}

// Fallback map center when geolocation is unavailable (configurable, defaults to Varanasi).
export const DEFAULT_CENTER: Coordinates = appConfig.map.defaultCenter;
