import { useState, type FormEvent } from "react";

import { API_BASE_URL, ApiError } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { appConfig } from "../config";
import type { UserRole } from "../types/api";

type LoginStep = "phone" | "otp";

function loginErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.code === "network") {
      return `Could not reach the SafeRoute API at ${API_BASE_URL}. Confirm VITE_API_URL is set correctly for this deployment and that this site's origin is allowed in the backend's CORS_ORIGINS.`;
    }
    if (error.code === "timeout") {
      return `The SafeRoute API at ${API_BASE_URL} took too long to respond. It may be waking up or unavailable — please try again.`;
    }
    if (error.code === "http") {
      return error.message;
    }
  }
  return fallback;
}

export function LoginScreen() {
  const { requestOtp, verifyOtp, enterDemoMode } = useAuth();
  const [step, setStep] = useState<LoginStep>("phone");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [otp, setOtp] = useState("");
  const [role, setRole] = useState<UserRole>("TRAVELER");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRequestOtp(event?: FormEvent) {
    event?.preventDefault();
    if (!phone.trim()) {
      setError("Enter your phone number first so we can send an OTP.");
      return;
    }

    try {
      setLoading(true);
      setError(null);
      await requestOtp({ phone: phone.trim(), name: name.trim(), role });
      setOtp("");
      setStep("otp");
    } catch (caught) {
      setError(
        loginErrorMessage(
          caught,
          "Could not request an OTP. Check that the SafeRoute API is reachable and try again."
        )
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(event?: FormEvent) {
    event?.preventDefault();
    if (!otp.trim()) {
      setError("Enter the OTP you received to continue.");
      return;
    }

    try {
      setLoading(true);
      setError(null);
      await verifyOtp({ phone: phone.trim(), otp: otp.trim(), name: name.trim(), role });
    } catch (caught) {
      setError(
        loginErrorMessage(
          caught,
          "Login failed. The OTP was invalid or expired. Request a new OTP and try again."
        )
      );
    } finally {
      setLoading(false);
    }
  }

  function handleChangeNumber() {
    setStep("phone");
    setOtp("");
    setError(null);
  }

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="brand brand-large">
          <img src="/icon.svg" alt="" className="brand-logo" width={40} height={40} />
          <span>SafeRoute</span>
        </div>

        <p className="eyebrow">Travel safety network</p>
        <h1 className="login-title">Find trusted local help when it matters most.</h1>
        <p className="subtitle">
          {step === "phone"
            ? "Sign in as a traveler or guardian. We will send a one-time password to your phone number."
            : `Enter the one-time password sent to ${phone.trim()}.`}
        </p>

        <div className="role-row" role="group" aria-label="Account role">
          {(["TRAVELER", "GUARDIAN"] as UserRole[]).map((item) => (
            <button
              key={item}
              type="button"
              className={`chip ${role === item ? "chip-selected" : ""}`}
              aria-pressed={role === item}
              onClick={() => setRole(item)}
            >
              {item === "TRAVELER" ? "Traveler" : "Guardian"}
            </button>
          ))}
        </div>

        {step === "phone" ? (
          <form className="login-form" onSubmit={handleRequestOtp}>
            <label className="field">
              <span className="field-label">Your name</span>
              <input
                className="input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Your name"
                autoComplete="name"
              />
            </label>

            <label className="field">
              <span className="field-label">Phone number</span>
              <input
                className="input"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder="Phone number"
                type="tel"
                autoComplete="tel"
              />
            </label>

            {error ? (
              <p className="error-text" role="alert">
                {error}
              </p>
            ) : null}

            <button type="submit" className="button button-primary" disabled={loading}>
              {loading ? "Sending..." : "Request OTP"}
            </button>
            {appConfig.demo.enabled ? (
              <button
                type="button"
                className="button button-ghost"
                onClick={() => enterDemoMode({ phone, name, role })}
              >
                Continue in demo mode
              </button>
            ) : null}
          </form>
        ) : (
          <form className="login-form" onSubmit={handleVerifyOtp}>
            <label className="field">
              <span className="field-label">OTP</span>
              <input
                className="input"
                value={otp}
                onChange={(event) => setOtp(event.target.value)}
                placeholder="Enter OTP"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
              />
            </label>

            {error ? (
              <p className="error-text" role="alert">
                {error}
              </p>
            ) : null}

            <button type="submit" className="button button-primary" disabled={loading}>
              {loading ? "Verifying..." : "Verify & Continue"}
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => void handleRequestOtp()}
              disabled={loading}
            >
              {loading ? "Sending..." : "Resend OTP"}
            </button>
            <button type="button" className="button button-ghost" onClick={handleChangeNumber}>
              Change phone number
            </button>
          </form>
        )}

        {appConfig.demo.enabled ? (
          <p className="login-footnote">
            Demo mode runs entirely in your browser with sample guardians and SOS alerts. No real
            alerts are sent.
          </p>
        ) : null}
      </div>
    </div>
  );
}
