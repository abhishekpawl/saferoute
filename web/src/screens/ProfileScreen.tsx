import { API_BASE_URL } from "../api/client";
import { useAuth } from "../context/AuthContext";

export function ProfileScreen() {
  const { user, signOut, isDemoSession } = useAuth();

  return (
    <div className="screen">
      <section className="card">
        <h1 className="profile-title">{user?.name}</h1>
        <p className="meta-text">Role: {user?.role}</p>
        <p className="meta-text">Phone: {user?.phone}</p>
        <p className="meta-text">
          Verified: {user?.is_verified ? "Yes" : "Pending guardian verification"}
        </p>
        {isDemoSession ? <p className="meta-text">Session: Demo mode bypass is active</p> : null}
      </section>

      <section className="card">
        <h2 className="section-title-small">Safety rules in this MVP</h2>
        <p className="meta-text">Phone numbers are masked during discovery.</p>
        <p className="meta-text">Guardians only appear when active and verified.</p>
        <p className="meta-text">SOS is intended for traveler accounts only.</p>
      </section>

      <section className="card">
        <h2 className="section-title-small">Web app</h2>
        <p className="meta-text">
          API endpoint: <code className="code">{API_BASE_URL}</code>
        </p>
        <p className="meta-text">
          Sessions are stored in this browser&apos;s localStorage. The native mobile app is unchanged
          and uses the same backend.
        </p>
      </section>

      <button type="button" className="button button-dark" onClick={signOut}>
        Sign out
      </button>
    </div>
  );
}
