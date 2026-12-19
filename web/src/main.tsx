import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, type SignInMethods, type User } from "./api.ts";
import { ConsentBanner } from "./ConsentBanner.tsx";
import { Dashboard } from "./Dashboard.tsx";
import { Footer } from "./Footer.tsx";
import { ReviewPage } from "./ReviewPage.tsx";
import { navigate, usePath } from "./router.ts";
import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource-variable/newsreader/opsz-italic.css";
import "@fontsource/ibm-plex-mono/400.css";
import mrHandy from "./assets/mr-handy.webp";
import "./styles.css";

function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [methods, setMethods] = useState<SignInMethods>({ github: true, google: false, wanderer: false });
  const path = usePath();

  useEffect(() => {
    api.me().then((r) => {
      setUser(r.user);
      setMethods(r.signIn);
    }).catch(() => setUser(null));
  }, []);

  if (user === undefined) return null;
  if (user === null) {
    document.title = "Mr. Handy · Fallout 2 pt-BR translation review";
    return (
      <>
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
          <div className="signin-actions">
            {methods.google && <a className="button primary" href="/auth/google">Sign in with Google</a>}
            {methods.wanderer && (
              <form method="post" action="/auth/guest">
                <button className="button" type="submit">Continue as a Wanderer</button>
              </form>
            )}
            {methods.github && (
              <a className={methods.google || methods.wanderer ? "link small" : "button primary"} href="/auth/login">
                {methods.google || methods.wanderer ? "Overseer sign-in (GitHub)" : "Sign in with GitHub"}
              </a>
            )}
          </div>
          {methods.wanderer && <p className="signin-note">Wanderers can read every file and keep drafts in this browser. Sign in with Google to send your review.</p>}
          <p className="signin-note"><a href="/privacy">Privacy</a></p>
        </main>
        <Footer />
        <ConsentBanner />
      </>
    );
  }

  const reviewing = path.startsWith("/review/") ? decodeURIComponent(path.slice("/review/".length)) : null;
  return (
    <>
      <header className="topbar">
        <a href="/" className="brand" onClick={(e) => { e.preventDefault(); navigate("/"); }}>Mr. Handy</a>
        <span className="who">
          {user.role === "wanderer" ? (
            <>
              <span className="role wanderer">Wanderer</span>
              {methods.google && <a href="/auth/google">Sign in with Google to submit</a>}
            </>
          ) : (
            <>
              {user.name}
              <span className={`role ${user.role}`}>{user.role === "overseer" ? "Overseer" : "Contributor"}</span>
            </>
          )}
          <button className="link" onClick={() => api.logout().then(() => setUser(null))}>{user.role === "wanderer" ? "Leave" : "Sign out"}</button>
        </span>
      </header>
      {reviewing ? <ReviewPage key={reviewing} path={reviewing} role={user.role} /> : <Dashboard role={user.role} />}
      <Footer />
      <ConsentBanner />
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
