import { useEffect, useRef, useState } from "react";

type GoogleCredentialResponse = {
  credential?: string;
};

type GoogleIdentityServices = {
  accounts: {
    id: {
      initialize: (config: {
        client_id: string;
        callback: (response: GoogleCredentialResponse) => void;
        ux_mode?: "popup" | "redirect";
      }) => void;
      renderButton: (
        parent: HTMLElement,
        options: {
          theme?: "outline" | "filled_blue" | "filled_black";
          size?: "large" | "medium" | "small";
          type?: "standard" | "icon";
          shape?: "rectangular" | "pill";
          text?: "signin_with" | "signup_with" | "continue_with" | "signin";
          logo_alignment?: "left" | "center";
          width?: number;
        }
      ) => void;
    };
  };
};

declare global {
  interface Window {
    google?: GoogleIdentityServices;
  }
}

const GIS_SCRIPT_SRC = "https://accounts.google.com/gsi/client";
let googleScriptPromise: Promise<void> | null = null;

function loadGoogleScript(): Promise<void> {
  if (window.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (googleScriptPromise) {
    return googleScriptPromise;
  }

  googleScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_SRC}"]`
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Google script failed")), {
        once: true,
      });
      return;
    }

    const script = document.createElement("script");
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener(
      "error",
      () => {
        googleScriptPromise = null;
        script.remove();
        reject(new Error("Google script failed"));
      },
      { once: true }
    );
    document.head.appendChild(script);
  });

  return googleScriptPromise;
}

type GoogleSignInButtonProps = {
  clientId: string;
  busy?: boolean;
  onCredential: (credential: string) => void;
  onUnavailable: () => void;
};

/**
 * Renders Google's official Identity Services button and returns the ID token
 * credential to the caller. The access token never passes through our JS.
 */
export function GoogleSignInButton({
  clientId,
  busy = false,
  onCredential,
  onUnavailable,
}: GoogleSignInButtonProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const credentialRef = useRef(onCredential);
  const unavailableRef = useRef(onUnavailable);
  const [ready, setReady] = useState(false);

  credentialRef.current = onCredential;
  unavailableRef.current = onUnavailable;

  useEffect(() => {
    let cancelled = false;
    setReady(false);

    loadGoogleScript()
      .then(() => {
        if (cancelled) return;
        const google = window.google;
        const container = containerRef.current;
        if (!google?.accounts?.id || !container) {
          unavailableRef.current();
          return;
        }

        container.innerHTML = "";
        google.accounts.id.initialize({
          client_id: clientId,
          callback: (response) => {
            if (response.credential) {
              credentialRef.current(response.credential);
            } else {
              unavailableRef.current();
            }
          },
          ux_mode: "popup",
        });

        const width = Math.max(200, Math.min(container.clientWidth || 320, 400));
        google.accounts.id.renderButton(container, {
          theme: "outline",
          size: "large",
          type: "standard",
          shape: "pill",
          text: "continue_with",
          logo_alignment: "center",
          width,
        });
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          unavailableRef.current();
        }
      });

    return () => {
      cancelled = true;
    };
  }, [clientId]);

  return (
    <div
      ref={containerRef}
      className={`google-signin ${ready ? "" : "google-signin-pending"} ${
        busy ? "google-signin-busy" : ""
      }`}
      aria-busy={!ready || busy}
    />
  );
}
