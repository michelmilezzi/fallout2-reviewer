import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, type User } from "./api.ts";
import { Dashboard } from "./Dashboard.tsx";
import { ReviewPage } from "./ReviewPage.tsx";
import { navigate, usePath } from "./router.ts";
import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource-variable/newsreader/opsz-italic.css";
import "@fontsource/ibm-plex-mono/400.css";
import mrHandy from "./assets/mr-handy.webp";
import "./styles.css";

function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const path = usePath();

  useEffect(() => {
    api.me().then((r) => setUser(r.user)).catch(() => setUser(null));
  }, []);

  if (user === undefined) return null;
  if (user === null) {
    document.title = "Mr. Handy";
    return (
      <main className="signin">
        <img className="signin-robot" src={mrHandy} alt="Mister Handy robot" width={280} height={280} />
        <h1 className="signin-name">Mr. Handy</h1>
        <p className="kicker">A courtesy of RobCo Industries</p>
        <p className="headline">
          Speak the
          <em>wasteland.</em>
        </p>
        <p className="lede">
          Your trusty Mister Handy is standing by to translate wasteland lingo into Brazilian Portuguese. Type a phrase,
          pick a direction, and let old world know-how do the rest. Gíria de radroach not included.
        </p>
        <a className="button primary" href="/auth/login">Sign in with GitHub</a>
      </main>
    );
  }

  const reviewing = path.startsWith("/review/") ? decodeURIComponent(path.slice("/review/".length)) : null;
  return (
    <>
      <header className="topbar">
        <a href="/" className="brand" onClick={(e) => { e.preventDefault(); navigate("/"); }}>Mr. Handy</a>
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
