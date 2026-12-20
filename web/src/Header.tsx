import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { api, type Downloads, type Role, type SignInMethods, type Stats, type User } from "./api.ts";
import { navigate } from "./router.ts";
import mrHandy from "./assets/mr-handy.webp";

const ROLE_LABEL: Record<Role, string> = { overseer: "Overseer", contributor: "Contributor", wanderer: "Wanderer" };

/** Dashboard fires this after it loads or syncs stats, so the header's progress bar stays current without a second request. */
export const STATS_EVENT = "ludovico:stats";
export function publishStats(stats: Stats) {
  dispatchEvent(new CustomEvent<Stats>(STATS_EVENT, { detail: stats }));
}

function initials(user: User): string {
  if (user.role === "wanderer") return "?";
  const words = (user.name || user.login).trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

function Avatar({ user }: { user: User }) {
  const [broken, setBroken] = useState(false);
  // Overseers sign in with GitHub, so their login is a GitHub login with a public avatar. Google users get initials.
  if (user.role === "overseer" && !broken) {
    return (
      <img
        className="avatar"
        src={`https://github.com/${encodeURIComponent(user.login)}.png?size=64`}
        alt=""
        width={28}
        height={28}
        onError={() => setBroken(true)}
      />
    );
  }
  return <span className="avatar initials" aria-hidden="true">{initials(user)}</span>;
}

export function Header({ user, methods, path, onSignOut }: { user: User; methods: SignInMethods; path: string; onSignOut: () => void }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [downloads, setDownloads] = useState<Downloads | null>(null);
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.stats().then(setStats).catch(() => setStats(null));
    api.downloads().then(setDownloads).catch(() => setDownloads(null));
    const onStats = (e: Event) => setStats((e as CustomEvent<Stats>).detail);
    addEventListener(STATS_EVENT, onStats);
    return () => removeEventListener(STATS_EVENT, onStats);
  }, []);

  // Close the menu on navigation, outside clicks and Escape.
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    addEventListener("mousedown", onClick);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("mousedown", onClick);
      removeEventListener("keydown", onKey);
    };
  }, [open]);

  const go = (to: string) => (e: ReactMouseEvent) => {
    e.preventDefault();
    navigate(to);
  };

  const wanderer = user.role === "wanderer";
  const latest = downloads?.latest;
  const downloadHref = latest?.file?.url ?? latest?.url;
  const reviewedPct = stats?.total ? (stats.reviewed / stats.total) * 100 : 0;
  const pendingPct = stats?.total ? (stats.pending / stats.total) * 100 : 0;
  const progressLabel = stats
    ? `${stats.reviewed.toLocaleString()} of ${stats.total.toLocaleString()} files reviewed and merged` +
      (stats.pending ? `, ${stats.pending.toLocaleString()} in open pull requests` : "")
    : "";

  const navLinks = (
    <>
      <a href="/" className={path === "/" ? "active" : undefined} aria-current={path === "/" ? "page" : undefined} onClick={go("/")}>
        Dashboard
      </a>
      {downloadHref && (
        <a href={downloadHref} title={latest?.file ? `${latest.file.name} (${latest.tag})` : `Release ${latest?.tag}`}>
          Download {latest?.tag}
        </a>
      )}
    </>
  );

  return (
    <header className="topbar">
      <a href="/" className="brand" onClick={go("/")} aria-label="Mr. Handy, Fallout 2 pt-BR: go to dashboard">
        <img className="brand-icon" src={mrHandy} alt="" width={34} height={34} />
        <span className="brand-name">Mr. Handy</span>
        <span className="brand-sub">Fallout 2 pt-BR</span>
      </a>

      <nav className="topnav" aria-label="Main">{navLinks}</nav>

      {stats && (
        <div className="progress-readout" title={progressLabel}>
          <span className="progress-count">
            {stats.reviewed.toLocaleString()}<span className="muted"> / {stats.total.toLocaleString()}</span>
          </span>
          <span className="progress-word">reviewed</span>
          <span className="progress-pct">{reviewedPct < 10 && reviewedPct > 0 ? reviewedPct.toFixed(1) : Math.round(reviewedPct)}%</span>
        </div>
      )}

      <div className="user-menu" ref={menuRef}>
        <button
          className="user-button"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <Avatar user={user} />
          {!wanderer && <span className="user-name">{user.name || user.login}</span>}
          <span className={`role ${user.role}`}>{ROLE_LABEL[user.role]}</span>
          <svg className="chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M1.5 3.5 5 7l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </button>
        {open && (
          <div className="menu" role="menu">
            <div className="menu-head">
              <strong>{wanderer ? "Wanderer" : user.name || user.login}</strong>
              <span className="muted">
                {wanderer ? "Guest: drafts stay in this browser" : user.role === "overseer" ? `@${user.login} · GitHub` : "Signed in with Google"}
              </span>
            </div>
            <div className="menu-nav">{navLinks}</div>
            {wanderer && methods.google && <a role="menuitem" href="/auth/google">Sign in with Google to submit</a>}
            <a role="menuitem" href="/privacy">Privacy</a>
            <button role="menuitem" className="menu-signout" onClick={onSignOut}>{wanderer ? "Leave" : "Sign out"}</button>
          </div>
        )}
      </div>

      {stats && stats.total > 0 && (
        <div
          className="topbar-progress"
          role="progressbar"
          aria-label={progressLabel}
          aria-valuemin={0}
          aria-valuemax={stats.total}
          aria-valuenow={stats.reviewed}
        >
          <div className="reviewed" style={{ width: `${reviewedPct}%` }} />
          <div className="pending" style={{ width: `${pendingPct}%` }} />
        </div>
      )}
    </header>
  );
}
