import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, type User } from "./api.ts";
import { Dashboard } from "./Dashboard.tsx";
import { ReviewPage } from "./ReviewPage.tsx";
import { navigate, usePath } from "./router.ts";
import "./styles.css";

function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const path = usePath();

  useEffect(() => {
    api.me().then((r) => setUser(r.user)).catch(() => setUser(null));
  }, []);

  if (user === undefined) return null;
  if (user === null) {
    document.title = "Ludovico";
    return (
      <main className="signin">
        <h1>Ludovico</h1>
        <p>Side by side review of the Fallout 2 Portuguese translation.</p>
        <a className="button primary" href="/auth/login">Sign in with GitHub</a>
      </main>
    );
  }

  const reviewing = path.startsWith("/review/") ? decodeURIComponent(path.slice("/review/".length)) : null;
  return (
    <>
      <header className="topbar">
        <a href="/" className="brand" onClick={(e) => { e.preventDefault(); navigate("/"); }}>Ludovico</a>
        <span className="who">
          {user.login}
          <button className="link" onClick={() => api.logout().then(() => setUser(null))}>Sign out</button>
        </span>
      </header>
      {reviewing ? <ReviewPage key={reviewing} path={reviewing} /> : <Dashboard />}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
