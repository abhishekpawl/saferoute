import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { AppShell } from "./components/AppShell";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { GuardiansMapScreen } from "./screens/GuardiansMapScreen";
import { LoginScreen } from "./screens/LoginScreen";
import { PlannerScreen } from "./screens/PlannerScreen";
import { ProfileScreen } from "./screens/ProfileScreen";
import { SafetyScreen } from "./screens/SafetyScreen";
import { TicketSearchScreen } from "./screens/TicketSearchScreen";

const AmbientBackground = lazy(() =>
  import("./components/AmbientBackground").then((module) => ({
    default: module.AmbientBackground,
  }))
);

function AppRoutes() {
  const { loading, token } = useAuth();

  if (loading) {
    return (
      <div className="loading-state">
        <span className="spinner" aria-hidden="true" />
        <p>Loading SafeRoute...</p>
      </div>
    );
  }

  if (!token) {
    return <LoginScreen />;
  }

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/tickets" replace />} />
        <Route path="/tickets" element={<TicketSearchScreen />} />
        <Route path="/planner" element={<PlannerScreen />} />
        <Route path="/guardians" element={<GuardiansMapScreen />} />
        <Route path="/safety" element={<SafetyScreen />} />
        <Route path="/profile" element={<ProfileScreen />} />
        <Route path="*" element={<Navigate to="/tickets" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <>
      <Suspense fallback={null}>
        <AmbientBackground />
      </Suspense>
      <BrowserRouter>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </BrowserRouter>
    </>
  );
}
