import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, type Downloads, type SignInMethods, type User } from "./api.ts";
import { ConsentBanner } from "./ConsentBanner.tsx";
import { Dashboard } from "./Dashboard.tsx";
import { Footer } from "./Footer.tsx";
import { Header } from "./Header.tsx";
import { ReviewPage } from "./ReviewPage.tsx";
import { usePath } from "./router.ts";
import { StarLink, useStars } from "./stars.tsx";
import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource-variable/newsreader/opsz-italic.css";
import "@fontsource/ibm-plex-mono/400.css";
import mrHandy from "./assets/mr-handy.webp";
import "./styles.css";

function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [methods, setMethods] = useState<SignInMethods>({
    github: true,
    google: false,
    wanderer: false,
  });
  const [downloads, setDownloads] = useState<Downloads | null>(null);
  const path = usePath();

  useEffect(() => {
    api
      .me()
      .then((r) => {
        setUser(r.user);
        setMethods(r.signIn);
      })
      .catch(() => setUser(null));
  }, []);

  // The sign-in page offers the latest release to everyone, signed in or not.
  useEffect(() => {
    if (user === null)
      api
        .downloads()
        .then(setDownloads)
        .catch(() => setDownloads(null));
  }, [user]);

  if (user === undefined) return null;
  if (user === null) {
    document.title = "Mr. Handy · Fallout 2 pt-BR translation review";
    return (
      <>
        <main className="signin">
          <img
            className="signin-robot"
            src={mrHandy}
            alt="Mister Handy robot"
            width={280}
            height={280}
          />
          <h1 className="signin-name">Mr. Handy</h1>
          <p className="kicker">A courtesy of RobCo Industries</p>
          <p className="headline">
            Speak the
            <em>wasteland.</em>
          </p>
          <p className="lede">
            Your trusty Mister Handy is standing by to translate wasteland lingo
            into Brazilian Portuguese. Type a phrase, pick a direction, and let
            old world know-how do the rest. Radroach slang not included.
          </p>
          <div className="signin-actions">
            {methods.google && (
              <a className="button primary" href="/auth/google">
                Sign in with Google
              </a>
            )}
            {methods.wanderer && (
              <form method="post" action="/auth/guest">
                <button className="button" type="submit">
                  Continue as a Wanderer
                </button>
              </form>
            )}
            {methods.github && (
              <a
                className={
                  methods.google || methods.wanderer
                    ? "link small"
                    : "button primary"
                }
                href="/auth/login"
              >
                {methods.google || methods.wanderer
                  ? "Overseer sign-in (GitHub)"
                  : "Sign in with GitHub"}
              </a>
            )}
          </div>
          {methods.wanderer && (
            <p className="signin-note">
              Wanderers can read every file and keep drafts in this browser.
              Sign in with Google to send your review.
            </p>
          )}
          {downloads?.latest?.file && (
            <DownloadBox
              latest={downloads.latest}
              file={downloads.latest.file}
              total={downloads.total}
            />
          )}
          <p className="signin-note">
            <a href="/privacy">Privacy</a>
          </p>
        </main>
        <Footer />
        <ConsentBanner />
      </>
    );
  }

  const reviewing = path.startsWith("/review/")
    ? decodeURIComponent(path.slice("/review/".length))
    : null;
  return (
    <>
      <Header
        user={user}
        methods={methods}
        path={path}
        onSignOut={() => api.logout().then(() => setUser(null))}
      />
      {reviewing ? (
        <ReviewPage key={reviewing} path={reviewing} role={user.role} />
      ) : (
        <Dashboard role={user.role} />
      )}
      <Footer />
      <ConsentBanner />
    </>
  );
}

type Latest = NonNullable<Downloads["latest"]>;

function DownloadBox({
  latest,
  file,
  total,
}: {
  latest: Latest;
  file: NonNullable<Latest["file"]>;
  total: number;
}) {
  const translation = useStars().find((r) => r.name.endsWith("/fallout2-ptbr"));
  const date = new Date(latest.publishedAt).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  return (
    <section className="signin-download" aria-label="Download the translation">
      <a className="button primary" href={file.url}>
        Download the translation ({latest.tag})
      </a>
      <p className="signin-note">
        {file.name} · released {date} · {total.toLocaleString()}{" "}
        {total === 1 ? "download" : "downloads"}
        <br />
        Extract it into your Fallout 2 folder. Set `language=pt_br` in
        fallout2.cfg.{" "}
        <a href={latest.url} target="_blank" rel="noreferrer">
          Release notes
        </a>
      </p>
      {translation && (
        <p className="signin-star">
          Liked it? <StarLink repo={translation} text="Star it on GitHub" />
        </p>
      )}
    </section>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
