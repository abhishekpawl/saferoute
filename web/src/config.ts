const env = import.meta.env;

export const DEMO_TOKEN = "demo-token";

function readString(value: string | undefined, fallback: string) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

function readOptionalString(value: string | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function readBoolean(value: string | undefined, fallback: boolean) {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return fallback;
}

function readNumber(value: string | undefined, fallback: number) {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readInteger(value: string | undefined, fallback: number) {
  return Math.trunc(readNumber(value, fallback));
}

export type DemoGuardianConfig = {
  id: string;
  user_id: string;
  name: string;
  phone_masked: string;
  rating_average: number;
  rating_count: number;
  lat_offset: number;
  lng_offset: number;
  distance_km: number;
  is_verified: boolean;
  is_active: boolean;
};

const DEFAULT_DEMO_GUARDIANS: DemoGuardianConfig[] = [
  {
    id: "demo-guardian-1",
    user_id: "demo-guardian-user-1",
    name: "Anaya Sharma",
    phone_masked: "91******24",
    rating_average: 4.8,
    rating_count: 31,
    lat_offset: 0.006,
    lng_offset: 0.004,
    distance_km: 0.8,
    is_verified: true,
    is_active: true,
  },
  {
    id: "demo-guardian-2",
    user_id: "demo-guardian-user-2",
    name: "Rohit Mehta",
    phone_masked: "91******76",
    rating_average: 4.6,
    rating_count: 18,
    lat_offset: -0.004,
    lng_offset: 0.003,
    distance_km: 0.63,
    is_verified: true,
    is_active: true,
  },
];

function readDemoGuardians(value: string | undefined): DemoGuardianConfig[] {
  if (!value?.trim()) {
    return DEFAULT_DEMO_GUARDIANS;
  }

  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) {
      return DEFAULT_DEMO_GUARDIANS;
    }

    const guardians = parsed.flatMap((entry, index): DemoGuardianConfig[] => {
      if (!entry || typeof entry !== "object") {
        return [];
      }

      const item = entry as Record<string, unknown>;
      const name = typeof item.name === "string" ? item.name.trim() : "";
      if (!name) {
        return [];
      }

      const numberValue = (key: string, fallback: number) => {
        const candidate = item[key];
        return typeof candidate === "number" && Number.isFinite(candidate) ? candidate : fallback;
      };
      const stringValue = (key: string, fallback: string) => {
        const candidate = item[key];
        return typeof candidate === "string" && candidate.trim() ? candidate.trim() : fallback;
      };

      const id = stringValue("id", `guardian-${index + 1}`);

      return [
        {
          id: `demo-${id}`,
          user_id: `demo-${id}-user`,
          name,
          phone_masked: stringValue("phone_masked", "Hidden"),
          rating_average: numberValue("rating_average", 5),
          rating_count: numberValue("rating_count", 0),
          lat_offset: numberValue("lat_offset", 0),
          lng_offset: numberValue("lng_offset", 0),
          distance_km: numberValue("distance_km", 0.5),
          is_verified: item.is_verified !== false,
          is_active: item.is_active !== false,
        },
      ];
    });

    return guardians.length > 0 ? guardians : DEFAULT_DEMO_GUARDIANS;
  } catch {
    return DEFAULT_DEMO_GUARDIANS;
  }
}

export const appConfig = {
  google: {
    // Public OAuth client ID; unset hides the Google sign-in button.
    clientId: readOptionalString(env.VITE_GOOGLE_CLIENT_ID),
  },
  demo: {
    enabled: readBoolean(env.VITE_DEMO_MODE_ENABLED, true),
    // Must be explicitly configured; unset disables the demo-OTP fallback.
    otpCode: readOptionalString(env.VITE_DEMO_OTP_CODE),
    userName: readString(env.VITE_DEMO_USER_NAME, "Demo traveler"),
    userPhone: readString(env.VITE_DEMO_USER_PHONE, "+91 90000 00000"),
    sosNotifiedGuardians: Math.max(0, readInteger(env.VITE_DEMO_SOS_NOTIFIED_GUARDIANS, 2)),
    guardians: readDemoGuardians(env.VITE_DEMO_GUARDIANS_JSON),
  },
  map: {
    defaultCenter: {
      lat: readNumber(env.VITE_DEFAULT_MAP_LAT, 25.3176),
      lng: readNumber(env.VITE_DEFAULT_MAP_LNG, 82.9739),
    },
  },
};
