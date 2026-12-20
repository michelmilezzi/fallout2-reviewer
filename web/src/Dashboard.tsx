import { useEffect, useMemo, useState } from "react";
import { api, type Downloads, type FileState, type FileSummary, type Role, type Session, type Stats } from "./api.ts";
import { draftPaths } from "./drafts.ts";
import { EndReviewButton } from "./EndReview.tsx";
import { publishStats } from "./Header.tsx";
import { randomFile } from "./pick.ts";
import { navigate, reviewUrl } from "./router.ts";

const STATE_LABEL: Record<FileState, string> = {
  unreviewed: "Not reviewed",
  marked: "Marked",
  pending: "In pull request",
  reviewed: "Reviewed",
};

export function Dashboard({ role }: { role: Role }) {
  const wanderer = role === "wanderer";
  const [stats, setStats] = useState<Stats | null>(null);
  const [files, setFiles] = useState<FileSummary[]>([]);
  const [session, setSession] = useState<Session>({ files: [] });
  const [query, setQuery] = useState("");
  const [folder, setFolder] = useState("");
  const [state, setState] = useState<FileState | "">("");
  const [error, setError] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [downloads, setDownloads] = useState<Downloads | null>(null);

  const load = () =>
    Promise.all([api.stats(), api.files(), api.session()])
      .then(([s, f, sess]) => {
        setStats(s);
        publishStats(s);
        setFiles(f);
        setSession(sess);
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    document.title = "Mr. Handy";
    load();
    // Separate from load(): a GitHub hiccup here must not break the dashboard.
    api.downloads().then(setDownloads).catch(() => setDownloads(null));
  }, []);

  const folders = useMemo(() => [...new Set(files.map((f) => f.folder))].sort(), [files]);
  const shown = files.filter(
    (f) =>
      (!folder || f.folder === folder) &&
      (!state || f.state === state) &&
      (!query || f.path.toLowerCase().includes(query.toLowerCase())),
  );

  const next = () => {
    const pick = randomFile(files, folder);
    if (pick) navigate(reviewUrl(pick.path));
  };

  const sync = async () => {
    setSyncing(true);
    try {
      const s = await api.sync();
      setStats(s);
      publishStats(s);
      setFiles(await api.files());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  if (error) return <main className="page"><p className="notice error">{error}</p></main>;
  if (!stats) return <main className="page"><p className="muted">Loading…</p></main>;

  const pct = stats.total ? (stats.reviewed / stats.total) * 100 : 0;
  const marked = new Set(session.files.map((f) => f.path));
  const drafts = draftPaths().filter((p) => !marked.has(p));
  return (
    <main className="page">
      <section className="cards">
        <div className="card wide">
          <div className="card-label">Reviewed and merged</div>
          <div className="big">
            {stats.reviewed} <span className="muted">of {stats.total} files</span>
          </div>
          <div className="bar"><div style={{ width: `${pct}%` }} /></div>
          <div className="folders">
            {stats.folders.map((f) => (
              <span key={f.folder}>{f.folder || "(root)"}: {f.reviewed}/{f.total}</span>
            ))}
          </div>
        </div>
        <div className="card">
          <div className="card-label">In open pull requests</div>
          <div className="big">{stats.pending}</div>
          {!wanderer && <button className="link" onClick={sync} disabled={syncing}>{syncing ? "Checking GitHub…" : "Check for merges"}</button>}
        </div>
        {downloads && (
          <div className="card">
            <div className="card-label">Downloads</div>
            <div className="big">{downloads.total.toLocaleString()}</div>
            {downloads.latest && (
              <a href={downloads.latest.url} target="_blank" rel="noreferrer">
                {downloads.latest.tag}: {downloads.latest.downloads.toLocaleString()}
              </a>
            )}
          </div>
        )}
        {wanderer ? (
          <div className="card">
            <div className="card-label">Drafts in this browser</div>
            <div className="big">{drafts.length}</div>
            <a href="/auth/google">Sign in with Google to submit</a>
          </div>
        ) : (
          <div className="card">
            <div className="card-label">Marked in this session</div>
            <div className="big">{session.files.length}</div>
            <EndReviewButton markedCount={session.files.length} onDone={() => { load(); }} />
          </div>
        )}
      </section>

      {drafts.length > 0 && (
        <section>
          <h2>Drafts in this browser</h2>
          <p className="muted">
            {wanderer ? "Edits you kept on this device. Sign in with Google to mark them as reviewed and send them." : "Edits not marked as reviewed yet. Open a file to continue."}
          </p>
          <ul className="files">
            {drafts.map((p) => (
              <li key={p}><a href={reviewUrl(p)} onClick={(e) => { e.preventDefault(); navigate(reviewUrl(p)); }}>{p}</a></li>
            ))}
          </ul>
        </section>
      )}

      {session.files.length > 0 && (
        <section>
          <h2>This review session</h2>
          <table className="list">
            <thead><tr><th>File</th><th>Lines</th><th>Changed</th><th>With warnings</th><th /></tr></thead>
            <tbody>
              {session.files.map((f) => (
                <tr key={f.path}>
                  <td><a href={reviewUrl(f.path)} onClick={(e) => { e.preventDefault(); navigate(reviewUrl(f.path)); }}>{f.path}</a></td>
                  <td>{f.lines_total}</td>
                  <td>{f.lines_changed}</td>
                  <td>{f.warnings}</td>
                  <td><button className="link" onClick={() => api.unmark(f.path).then(load)}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section>
        <div className="section-head">
          <h2>Files</h2>
          <button className="button primary" onClick={next}>Review a random file</button>
        </div>
        <div className="filters">
          <input type="search" placeholder="Search file name" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select value={folder} onChange={(e) => setFolder(e.target.value)}>
            <option value="">All folders</option>
            {folders.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
          <select value={state} onChange={(e) => setState(e.target.value as FileState | "")}>
            <option value="">Any status</option>
            {Object.entries(STATE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <span className="muted">{shown.length} files</span>
        </div>
        <ul className="files">
          {shown.map((f) => (
            <li key={f.path}>
              {f.translated ? (
                <a href={reviewUrl(f.path)} onClick={(e) => { e.preventDefault(); navigate(reviewUrl(f.path)); }}>{f.path}</a>
              ) : (
                <span className="muted" title="No file in translated/ yet">{f.path}</span>
              )}
              <span className={`badge ${f.state}`}>{f.translated ? STATE_LABEL[f.state] : "Not translated"}</span>
            </li>
          ))}
        </ul>
      </section>

      {stats.pullRequests.length > 0 && (
        <section>
          <h2>Pull requests</h2>
          <table className="list">
            <thead><tr><th>Pull request</th><th>Status</th><th>Files</th><th>Lines changed</th><th>Opened</th></tr></thead>
            <tbody>
              {stats.pullRequests.map((p) => (
                <tr key={p.number}>
                  <td><a href={p.url} target="_blank" rel="noreferrer">#{p.number}</a></td>
                  <td><span className={`badge ${p.status}`}>{p.status === "submitted" ? "Open" : p.status === "merged" ? "Merged" : "Closed"}</span></td>
                  <td>{p.files}</td>
                  <td>{p.linesChanged}</td>
                  <td>{new Date(p.submittedAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}
