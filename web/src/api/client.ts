const configuredBaseUrl = import.meta.env.VITE_API_URL?.trim();

export const API_BASE_URL = (configuredBaseUrl || "http://localhost:8000/api/v1").replace(/\/+$/, "");

let accessToken: string | null = null;
let unauthorizedHandler: (() => void | Promise<void>) | null = null;

const DEVICE_ID_KEY = "saferoute-device-id";
const DEVICE_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
let memoryDeviceId: string | null = null;

function generateDeviceId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const random = Math.random().toString(36).slice(2, 14);
  return `web-${Date.now().toString(36)}-${random}`;
}

/**
 * Returns a stable per-browser identifier persisted across sign-outs so new
 * accounts can be tied to the same device even if the network/IP changes.
 */
export function getDeviceId(): string {
  if (memoryDeviceId) {
    return memoryDeviceId;
  }
  try {
    const stored = window.localStorage.getItem(DEVICE_ID_KEY);
    if (stored && DEVICE_ID_PATTERN.test(stored)) {
      memoryDeviceId = stored;
      return stored;
    }
    const generated = generateDeviceId();
    window.localStorage.setItem(DEVICE_ID_KEY, generated);
    memoryDeviceId = generated;
    return generated;
  } catch {
    memoryDeviceId = generateDeviceId();
    return memoryDeviceId;
  }
}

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

type StreamRequestOptions<T> = {
  body?: unknown;
  timeoutMs?: number;
  auth?: boolean;
  onEvent: (event: T) => void;
};

async function errorFromResponse(response: Response): Promise<ApiError> {
  let detail = `Request failed with status ${response.status}.`;
  try {
    const data = (await response.json()) as { detail?: unknown };
    if (typeof data.detail === "string") {
      detail = data.detail;
    }
  } catch {
    // The response body was not JSON; keep the generic message.
  }
  return new ApiError(detail, { status: response.status, code: "http" });
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, timeoutMs = 15000, auth = true } = options;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      signal: controller.signal,
      headers: {
        "X-Device-Id": getDeviceId(),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(auth && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (response.status === 401 && unauthorizedHandler) {
      await unauthorizedHandler();
    }

    if (!response.ok) {
      throw await errorFromResponse(response);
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

/**
 * POSTs to an SSE endpoint, invoking onEvent for every `data:` JSON payload.
 * Uses fetch rather than EventSource so auth headers and request bodies work.
 */
export async function streamRequest<T = unknown>(
  path: string,
  options: StreamRequestOptions<T>
): Promise<void> {
  const { body, timeoutMs = 120000, auth = true, onEvent } = options;
  const controller = new AbortController();
  let timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  const armTimeout = () => {
    window.clearTimeout(timeoutId);
    timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  };

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Accept: "text/event-stream",
        "X-Device-Id": getDeviceId(),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(auth && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (response.status === 401 && unauthorizedHandler) {
      await unauthorizedHandler();
    }

    if (!response.ok) {
      throw await errorFromResponse(response);
    }

    if (!response.body) {
      throw new ApiError("The planner did not return a response stream.", {
        status: null,
        code: "network",
      });
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    const dispatchBlock = (block: string) => {
      const dataLines = block
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart());
      if (dataLines.length === 0) {
        return;
      }
      const raw = dataLines.join("\n").trim();
      if (!raw || raw === "[DONE]") {
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new ApiError("Received an unexpected response from the planner.", {
          status: null,
          code: "network",
        });
      }
      onEvent(parsed as T);
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }
        armTimeout();
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() ?? "";
        for (const block of blocks) {
          dispatchBlock(block);
        }
      }
      buffer += decoder.decode().replace(/\r\n/g, "\n");
      if (buffer.trim()) {
        dispatchBlock(buffer);
      }
    } finally {
      reader.releaseLock();
    }
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiError("The request timed out.", { status: null, code: "timeout" });
    }
    throw new ApiError("Could not reach the SafeRoute API.", { status: null, code: "network" });
  } finally {
    window.clearTimeout(timeoutId);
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
