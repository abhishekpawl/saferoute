import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { ApiError } from "../api/client";
import { GoogleSignInButton } from "../components/GoogleSignInButton";
import { useAuth } from "../context/AuthContext";
import { appConfig } from "../config";
import type { UserRole } from "../types/api";

type LoginStep = "phone" | "otp";

const OTP_LENGTH = 6;

function emptyOtp() {
  return Array<string>(OTP_LENGTH).fill("");
}

function loginErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.code === "http" && error.status === 429) {
      return error.message;
    }
    if (error.code === "network") {
      return "Could not connect. Please check your internet connection and try again.";
    }
    if (error.code === "timeout") {
      return "The server took too long to respond. Please try again.";
    }
    if (error.code === "http" && (error.status ?? 0) >= 500) {
      return "The service is temporarily unavailable. Please try again shortly.";
    }
  }
  return fallback;
}

export function LoginScreen() {
  const { requestOtp, verifyOtp, signInWithGoogle, enterDemoMode } = useAuth();
  const [step, setStep] = useState<LoginStep>("phone");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [otpDigits, setOtpDigits] = useState<string[]>(emptyOtp);
  const [role, setRole] = useState<UserRole>("TRAVELER");
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleUnavailable, setGoogleUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);
  const otpValue = otpDigits.join("");

  function focusOtp(index: number) {
    const target = otpRefs.current[Math.max(0, Math.min(OTP_LENGTH - 1, index))];
    target?.focus();
    target?.select();
  }

  useEffect(() => {
    if (step !== "otp") {
      return;
    }
    const frame = window.requestAnimationFrame(() => focusOtp(0));
    return () => window.cancelAnimationFrame(frame);
  }, [step]);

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
      setOtpDigits(emptyOtp());
      setStep("otp");
      window.requestAnimationFrame(() => focusOtp(0));
    } catch (caught) {
      setError(
        loginErrorMessage(
          caught,
          "Could not request an OTP. Please try again."
        )
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(event?: FormEvent) {
    event?.preventDefault();
    if (otpValue.length !== OTP_LENGTH) {
      setError(`Enter the ${OTP_LENGTH}-digit OTP you received to continue.`);
      const firstEmpty = otpDigits.findIndex((digit) => !digit);
      focusOtp(firstEmpty === -1 ? OTP_LENGTH - 1 : firstEmpty);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      await verifyOtp({ phone: phone.trim(), otp: otpValue, name: name.trim(), role });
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
    setOtpDigits(emptyOtp());
    setError(null);
  }

  async function handleGoogleCredential(credential: string) {
    if (googleLoading) {
      return;
    }
    try {
      setGoogleLoading(true);
      setError(null);
      await signInWithGoogle({ credential, role });
    } catch (caught) {
      setError(loginErrorMessage(caught, "Google sign-in failed. Please try again."));
    } finally {
      setGoogleLoading(false);
    }
  }

  function handleOtpChange(index: number, rawValue: string) {
    if (!rawValue) {
      setOtpDigits((current) => {
        if (!current[index]) {
          return current;
        }
        const next = [...current];
        next[index] = "";
        return next;
      });
      return;
    }

    const digits = rawValue.replace(/\D/g, "");
    if (!digits) {
      return;
    }

    const chars = digits.slice(0, OTP_LENGTH - index).split("");
    setOtpDigits((current) => {
      const next = [...current];
      chars.forEach((digit, offset) => {
        next[index + offset] = digit;
      });
      return next;
    });
    focusOtp(index + chars.length);
  }

  function handleOtpKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace" && !otpDigits[index] && index > 0) {
      event.preventDefault();
      setOtpDigits((current) => {
        const next = [...current];
        next[index - 1] = "";
        return next;
      });
      focusOtp(index - 1);
      return;
    }

    if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusOtp(index - 1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      focusOtp(index + 1);
    }
  }

  function handleOtpPaste(index: number, event: ClipboardEvent<HTMLInputElement>) {
    const pastedDigits = event.clipboardData.getData("text").replace(/\D/g, "");
    if (!pastedDigits) {
      return;
    }
    event.preventDefault();
    const start = pastedDigits.length >= OTP_LENGTH ? 0 : index;
    const chars = pastedDigits.slice(0, OTP_LENGTH - start).split("");
    setOtpDigits((current) => {
      const next = [...current];
      chars.forEach((digit, offset) => {
        next[start + offset] = digit;
      });
      return next;
    });
    focusOtp(start + chars.length);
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

        {step === "phone" && appConfig.google.clientId ? (
          <div className="google-signin-section">
            {googleUnavailable ? (
              <p className="login-footnote">Google sign-in is unavailable right now.</p>
            ) : (
              <GoogleSignInButton
                clientId={appConfig.google.clientId}
                busy={googleLoading}
                onCredential={(credential) => void handleGoogleCredential(credential)}
                onUnavailable={() => setGoogleUnavailable(true)}
              />
            )}
            <div className="login-divider">
              <span>or continue with phone</span>
            </div>
          </div>
        ) : null}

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
            <div className="field">
              <span className="field-label">OTP</span>
              <div className="otp-inputs" role="group" aria-label="One-time password">
                {otpDigits.map((digit, index) => (
                  <input
                    key={index}
                    ref={(node) => {
                      otpRefs.current[index] = node;
                    }}
                    className="otp-input"
                    value={digit}
                    onChange={(event) => handleOtpChange(index, event.target.value)}
                    onKeyDown={(event) => handleOtpKeyDown(index, event)}
                    onPaste={(event) => handleOtpPaste(index, event)}
                    onFocus={(event) => event.currentTarget.select()}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={OTP_LENGTH}
                    autoComplete={index === 0 ? "one-time-code" : "off"}
                    aria-label={`OTP digit ${index + 1} of ${OTP_LENGTH}`}
                    disabled={loading}
                  />
                ))}
              </div>
            </div>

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
