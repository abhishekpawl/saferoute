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

      <button type="button" className="button button-dark" onClick={signOut}>
        Sign out
      </button>
    </div>
  );
}
