import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";

import { ApiError, request, setAccessToken, setUnauthorizedHandler } from "../api/client";
import { DEMO_TOKEN, appConfig } from "../config";
import type { AuthSession, OtpRequestResponse, User, UserRole } from "../types/api";

type AuthContextValue = {
  loading: boolean;
  token: string | null;
  user: User | null;
  isDemoSession: boolean;
  requestOtp: (input: { phone: string; name?: string; role: UserRole }) => Promise<OtpRequestResponse>;
  verifyOtp: (input: { phone: string; otp: string; name?: string; role: UserRole }) => Promise<void>;
  signInWithGoogle: (input: { credential: string; role: UserRole }) => Promise<void>;
  enterDemoMode: (input?: { phone?: string; name?: string; role?: UserRole }) => void;
  signOut: () => void;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const TOKEN_KEY = "saferoute-token";
const USER_KEY = "saferoute-user";

function decodeJwtPayload(token: string) {
  try {
    const parts = token.split(".");
    if (parts.length < 2) {
      return null;
    }

    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const decoded = window.atob(padded);
    return JSON.parse(decoded) as { exp?: number };
  } catch {
    return null;
  }
}

function isExpiredToken(token: string) {
  if (!token || token === DEMO_TOKEN) {
    return false;
  }

  const payload = decodeJwtPayload(token);
  if (!payload?.exp) {
    return false;
  }

  return payload.exp <= Math.floor(Date.now() / 1000);
}

function readStoredUser(): User | null {
  try {
    const stored = window.localStorage.getItem(USER_KEY);
    return stored ? (JSON.parse(stored) as User) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [loading, setLoading] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);

  const clearSession = useCallback(() => {
    setToken(null);
    setUser(null);
    setAccessToken(null);
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(USER_KEY);
  }, []);

  const persistSession = useCallback((nextToken: string, nextUser: User) => {
    setToken(nextToken);
    setUser(nextUser);
    setAccessToken(nextToken === DEMO_TOKEN ? null : nextToken);
    window.localStorage.setItem(TOKEN_KEY, nextToken);
    window.localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
  }, []);

  useEffect(() => {
    const storedToken = window.localStorage.getItem(TOKEN_KEY);
    const storedUser = readStoredUser();

    if (storedToken && (isExpiredToken(storedToken) || (storedToken === DEMO_TOKEN && !appConfig.demo.enabled))) {
      clearSession();
    } else if (storedToken) {
      setToken(storedToken);
      setAccessToken(storedToken === DEMO_TOKEN ? null : storedToken);
      if (storedUser) {
        setUser(storedUser);
      }
    }

    setLoading(false);
  }, [clearSession]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession();
    });

    return () => {
      setUnauthorizedHandler(null);
    };
  }, [clearSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      loading,
      token,
      user,
      isDemoSession: token === DEMO_TOKEN,
      requestOtp: async ({ phone, name, role }) => {
        return request<OtpRequestResponse>("/auth/request-otp", {
          method: "POST",
          body: { phone, name, role },
          auth: false,
          timeoutMs: 45000,
        });
      },
      verifyOtp: async ({ phone, otp, name, role }) => {
        try {
          const data = await request<AuthSession>("/auth/verify-otp", {
            method: "POST",
            body: { phone, otp, name, role },
            auth: false,
            timeoutMs: 45000,
          });
          persistSession(data.access_token, data.user);
        } catch (error) {
          if (error instanceof ApiError && error.code === "http" && error.status === 429) {
            throw error;
          }
          // Mirrors the mobile app: the configured demo OTP unlocks a browser-only
          // demo session when the API is unreachable or the OTP is rejected.
          if (!appConfig.demo.enabled || !appConfig.demo.otpCode || otp !== appConfig.demo.otpCode) {
            throw error;
          }

          const demoUser: User = {
            id: `demo-${phone.replace(/\D/g, "") || "user"}`,
            name: name?.trim() || appConfig.demo.userName,
            phone,
            role,
            is_verified: role === "TRAVELER",
            created_at: new Date().toISOString(),
          };

          persistSession(DEMO_TOKEN, demoUser);
        }
      },
      signInWithGoogle: async ({ credential, role }) => {
        const data = await request<AuthSession>("/auth/google", {
          method: "POST",
          body: { credential, role },
          auth: false,
          timeoutMs: 45000,
        });
        persistSession(data.access_token, data.user);
      },
      enterDemoMode: ({ phone, name, role } = {}) => {
        if (!appConfig.demo.enabled) {
          return;
        }

        const demoUser: User = {
          id: "demo-web-user",
          name: name?.trim() || appConfig.demo.userName,
          phone: phone?.trim() || appConfig.demo.userPhone,
          role: role ?? "TRAVELER",
          is_verified: (role ?? "TRAVELER") === "TRAVELER",
          created_at: new Date().toISOString(),
        };

        persistSession(DEMO_TOKEN, demoUser);
      },
      signOut: clearSession,
    }),
    [clearSession, loading, persistSession, token, user]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return value;
}
