import { useEffect, useRef } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";

import { useAuth } from "../context/AuthContext";
import { Icon } from "./Icon";

const tabs = [
  { path: "/tickets", label: "Tickets", icon: "ticket" },
  { path: "/planner", label: "Planner", icon: "sparkles" },
  { path: "/guardians", label: "Guardians", icon: "people" },
  { path: "/safety", label: "Safety", icon: "shield" },
  { path: "/profile", label: "Profile", icon: "person" },
] as const;

export function AppShell() {
  const { user, signOut } = useAuth();
  const location = useLocation();
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [location.pathname]);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-inner">
          <div className="brand">
            <img src="/icon.svg" alt="" className="brand-logo" width={32} height={32} />
            <span>SafeRoute</span>
          </div>

          <nav className="top-nav" aria-label="Primary">
            {tabs.map((tab) => (
              <NavLink
                key={tab.path}
                to={tab.path}
                className={({ isActive }) => `top-nav-link ${isActive ? "top-nav-link-active" : ""}`}
              >
                <Icon name={tab.icon} size={18} />
                <span>{tab.label}</span>
              </NavLink>
            ))}
          </nav>

          <div className="account-area">
            <span className="account-name" title={user?.phone ?? user?.email ?? undefined}>
              {user?.name}
            </span>
            <button type="button" className="button button-small button-secondary" onClick={signOut}>
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="app-main" ref={mainRef}>
        <Outlet />
      </main>

      <nav className="bottom-nav" aria-label="Primary">
        {tabs.map((tab) => (
          <NavLink
            key={tab.path}
            to={tab.path}
            aria-label={tab.label}
            className={({ isActive }) => `bottom-nav-item ${isActive ? "bottom-nav-item-active" : ""}`}
          >
            <span className="bottom-nav-icon">
              <Icon name={tab.icon} size={20} />
            </span>
            <span className="bottom-nav-label">{tab.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
