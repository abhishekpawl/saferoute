/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  readonly VITE_DEMO_MODE_ENABLED?: string;
  readonly VITE_DEMO_OTP_CODE?: string;
  readonly VITE_DEMO_USER_NAME?: string;
  readonly VITE_DEMO_USER_PHONE?: string;
  readonly VITE_DEMO_SOS_NOTIFIED_GUARDIANS?: string;
  readonly VITE_DEMO_GUARDIANS_JSON?: string;
  readonly VITE_DEFAULT_MAP_LAT?: string;
  readonly VITE_DEFAULT_MAP_LNG?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
