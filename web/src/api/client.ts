const configuredBaseUrl = import.meta.env.VITE_API_URL?.trim();

export const API_BASE_URL = (configuredBaseUrl || "http://localhost:8000/api/v1").replace(/\/+$/, "");

let accessToken: string | null = null;
let unauthorizedHandler: (() => void | Promise<void>) | null = null;

export class ApiError extends Error {
  readonly status: number | null;
  readonly code: "http" | "network" | "timeout";

  constructor(message: string, options: { status: number | null; code: ApiError["code"] }) {
    super(message);
    this.name = "ApiError";
    this.status = options.status;
    this.code = options.code;
  }
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  timeoutMs?: number;
  auth?: boolean;
};

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, timeoutMs = 15000, auth = true } = options;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      signal: controller.signal,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(auth && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (response.status === 401 && unauthorizedHandler) {
      await unauthorizedHandler();
    }

    if (!response.ok) {
      let detail = `Request failed with status ${response.status}.`;
      try {
        const data = (await response.json()) as { detail?: unknown };
        if (typeof data.detail === "string") {
          detail = data.detail;
        }
      } catch {
        // The response body was not JSON; keep the generic message.
      }
      throw new ApiError(detail, { status: response.status, code: "http" });
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiError("The request timed out.", { status: null, code: "timeout" });
    }

    throw new ApiError("Could not reach the SafeRoute API.", { status: null, code: "network" });
  } finally {
    window.clearTimeout(timeout);
  }
}

export function setAccessToken(token?: string | null) {
  accessToken = token ?? null;
}

export function setUnauthorizedHandler(handler: (() => void | Promise<void>) | null) {
  unauthorizedHandler = handler;
}

export function getRealtimeUrl(token: string) {
  const wsBase = API_BASE_URL.replace(/^http/, "ws").replace(/\/api\/v1$/, "");
  return `${wsBase}/api/v1/ws/realtime?token=${encodeURIComponent(token)}`;
}
