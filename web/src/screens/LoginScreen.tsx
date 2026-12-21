import { useState, type FormEvent } from "react";

import { useAuth } from "../context/AuthContext";
import type { UserRole } from "../types/api";

export function LoginScreen() {
  const { requestOtp, verifyOtp, enterDemoMode } = useAuth();
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [otp, setOtp] = useState("");
  const [role, setRole] = useState<UserRole>("TRAVELER");
  const [loading, setLoading] = useState(false);
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleRequestOtp() {
    if (!phone.trim()) {
      setError("Enter your phone number first so we can send an OTP.");
      return;
    }

    try {
      setLoading(true);
      setError(null);
      setNotice(null);
      const response = await requestOtp({ phone: phone.trim(), name: name.trim(), role });
      setDevOtp(response.dev_otp ?? null);
      setNotice(response.dev_otp ? `OTP generated for testing: ${response.dev_otp}` : response.message);
    } catch {
      setError("Could not request an OTP. Check that the SafeRoute API is reachable and try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(event?: FormEvent) {
    event?.preventDefault();
    if (!phone.trim() || !otp.trim()) {
      setError("Enter your phone number and OTP to continue.");
      return;
    }

    try {
      setLoading(true);
      setError(null);
      await verifyOtp({ phone: phone.trim(), otp: otp.trim(), name: name.trim(), role });
    } catch {
      setError("Login failed. The OTP was invalid or expired.");
    } finally {
      setLoading(false);
    }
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
          Sign in as a traveler or guardian. For testing, you can enter the configured fallback OTP
          directly or continue in demo mode.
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

        <form className="login-form" onSubmit={handleVerifyOtp}>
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

          <label className="field">
            <span className="field-label">OTP</span>
            <input
              className="input"
              value={otp}
              onChange={(event) => setOtp(event.target.value)}
              placeholder="Enter OTP"
              inputMode="numeric"
              autoComplete="one-time-code"
            />
          </label>

          <p className="helper-text">Test OTP: 123456</p>
          {devOtp ? <p className="notice-text">Requested OTP: {devOtp}</p> : null}
          {notice && !devOtp ? <p className="notice-text">{notice}</p> : null}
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
            onClick={handleRequestOtp}
            disabled={loading}
          >
            {loading ? "Sending..." : "Request OTP Instead"}
          </button>
          <button
            type="button"
            className="button button-ghost"
            onClick={() => enterDemoMode({ phone, name, role })}
          >
            Continue in demo mode
          </button>
        </form>

        <p className="login-footnote">
          Demo mode runs entirely in your browser with sample guardians and SOS alerts. No real alerts
          are sent.
        </p>
      </div>
    </div>
  );
}
