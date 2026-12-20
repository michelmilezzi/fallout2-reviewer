import { useEffect, useMemo, useRef, useState } from "react";
import { checkLine, visibleLength, type Issue } from "../../shared/checks.ts";
import { api, type FileDetail, type FileSummary, type Role } from "./api.ts";
import { clearDraft, loadDraft, saveDraft } from "./drafts.ts";
import { EndReviewButton } from "./EndReview.tsx";
import { nextFile, randomFile, randomPool } from "./pick.ts";
import { navigate, reviewUrl } from "./router.ts";

function AutoTextarea({ value, onChange, readOnly, invalid }: { value: string; onChange?: (v: string) => void; readOnly?: boolean; invalid?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      readOnly={readOnly}
      aria-invalid={invalid}
      spellCheck={!readOnly}
      lang={readOnly ? "en" : "pt-BR"}
      onChange={(e) => onChange?.(e.target.value)}
    />
  );
}

export function ReviewPage({ path, role }: { path: string; role: Role }) {
  const wanderer = role === "wanderer";
  const name = path.split("/").pop()!;
  const [file, setFile] = useState<FileDetail | null>(null);
  const [texts, setTexts] = useState<string[]>([]);
  const [saved, setSaved] = useState<string[] | null>(null);
  const [markedCount, setMarkedCount] = useState(0);
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string; href?: string } | null>(null);
  const [files, setFiles] = useState<FileSummary[]>([]);

  useEffect(() => {
    document.title = name;
    api.file(path).then((f) => {
      setFile(f);
      // Edits kept in this browser win: they are newer than what was marked.
      const draft = f.state === "pending" ? null : loadDraft(path, f.lines.length);
      setTexts(draft?.texts ?? f.marked ?? f.lines.map((l) => l.translated));
      setSaved(f.marked);
      if (draft) setMessage({ kind: "ok", text: `Restored your draft from ${new Date(draft.savedAt).toLocaleString()}.` });
    }).catch((e) => setMessage({ kind: "error", text: e.message }));
    api.session().then((s) => setMarkedCount(s.files.length));
    // Fetched per file so the random pool reflects files marked since the last one.
    api.files().then(setFiles).catch(() => setFiles([]));
  }, [path]);

  const issues: Issue[][] = useMemo(
    () => (file ? file.lines.map((l, i) => checkLine(file.format, l.original, texts[i] ?? "", file.rule)) : []),
    [file, texts],
  );

  const baseline = file ? saved ?? file.lines.map((l) => l.translated) : [];
  const dirty = file ? texts.some((t, i) => t !== baseline[i]) : false;
  // Every edit is kept in this browser until the file is marked, so nothing is lost on leaving.
  useEffect(() => {
    if (!file || file.state === "pending") return;
    if (dirty) saveDraft(path, texts);
    else clearDraft(path);
  }, [file, texts, dirty, path]);

  if (!file) {
    return <main className="page"><h1>{name}</h1>{message ? <p className={`notice ${message.kind}`}>{message.text}</p> : <p className="muted">Loading…</p>}</main>;
  }

  const errors = issues.filter((x) => x.some((i) => i.severity === "error")).length;
  const flagged = issues.filter((x) => x.length).length;
  const edited = texts.filter((t, i) => t !== file.lines[i].translated).length;
  const locked = file.state === "pending";

  const mark = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await api.mark(path, texts);
      clearDraft(path);
      setSaved(texts);
      setFile({ ...file, state: "marked" });
      setMarkedCount((await api.session()).files.length);
      setMessage({ kind: "ok", text: `Marked as reviewed: ${r.linesChanged} lines changed, ${r.warnings} with warnings. It goes to GitHub when you end the review.` });
    } catch (e) {
      setMessage({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const back = () => navigate("/");
  // Unsaved edits are safe to leave: they are kept as a draft in this browser.
  const next = nextFile(files, path);
  const random = () => {
    const pick = randomFile(files, "", path);
    if (pick) navigate(reviewUrl(pick.path));
  };
  const hasRandom = randomPool(files, "", path).length > 0;

  return (
    <main className="page review">
      <div className="review-head">
        <div>
          <button className="link" onClick={back}>← All files</button>
          <h1>{name}</h1>
          <div className="muted">
            {path} · {file.lines.length} lines · {edited} edited · {flagged} flagged
            {file.state !== "unreviewed" && <span className={`badge ${file.state}`}>{{ marked: "Marked", pending: "In pull request", reviewed: "Reviewed" }[file.state]}</span>}
          </div>
        </div>
        <div className="actions">
          <label className="toggle">
            <input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} /> Only flagged lines
          </label>
          {dirty && (
            <button className="link small" onClick={() => setTexts(baseline)}>Discard my edits</button>
          )}
          <button className="button" onClick={() => next && navigate(reviewUrl(next.path))} disabled={!next} title={next ? next.path : "This is the last file"}>
            Next
          </button>
          <button className="button" onClick={random} disabled={!hasRandom} title={hasRandom ? "A random file nobody has reviewed yet" : "No other unreviewed files"}>
            Next Random
          </button>
          {wanderer ? (
            <span className="muted small">{dirty ? "Draft kept in this browser. " : ""}<a href="/auth/google">Sign in with Google to submit</a></span>
          ) : (
          <>
          <button
            className="button primary"
            onClick={mark}
            disabled={busy || locked || errors > 0}
            title={locked ? "This file is in a pull request that is not merged yet" : errors ? "Fix the lines marked in red first" : undefined}
          >
            {busy ? "Saving…" : locked ? "In pull request" : saved && !dirty ? "Marked as reviewed" : "Mark as reviewed"}
          </button>
          <EndReviewButton
            markedCount={markedCount}
            disabled={dirty}
            disabledReason={dirty ? "Mark this file as reviewed first, or undo your edits" : undefined}
            onDone={(r) => {
              setMarkedCount(0);
              setFile({ ...file, state: "pending" });
              setMessage({ kind: "ok", text: `Pull request opened with ${r.files} file${r.files === 1 ? "" : "s"}: `, href: r.prUrl });
            }}
            onError={(text) => setMessage({ kind: "error", text })}
          />
          </>
          )}
        </div>
      </div>
      {message && (
        <p className={`notice ${message.kind}`}>
          {message.text}
          {message.href && <a href={message.href} target="_blank" rel="noreferrer">{message.href}</a>}
        </p>
      )}
      {locked && !message && <p className="notice">This file is waiting in an open pull request. It can be reviewed again after that is merged or closed.</p>}

      <div className="lines" role="table">
        <div className="line header" role="row">
          <span role="columnheader">#</span>
          <span role="columnheader">Original</span>
          <span role="columnheader">Translation</span>
          <span role="columnheader">Length</span>
        </div>
        {file.lines.map((line, i) => {
          const lineIssues = issues[i] ?? [];
          if (onlyFlagged && !lineIssues.length) return null;
          const o = visibleLength(line.original);
          const t = visibleLength(texts[i] ?? "");
          const severity = lineIssues.some((x) => x.severity === "error") ? "error" : lineIssues.some((x) => x.kind === "length-strong") ? "strong" : lineIssues.length ? "warning" : "";
          return (
            <div key={i} className={`line ${severity} ${texts[i] !== line.translated ? "edited" : ""}`} role="row">
              <span className="id" title={line.sound ? `Sound: ${line.sound}` : undefined}>
                {line.id}
                {line.sound && <small>{line.sound}</small>}
              </span>
              <AutoTextarea value={line.original} readOnly />
              <div>
                <AutoTextarea
                  value={texts[i] ?? ""}
                  readOnly={locked}
                  invalid={severity === "error"}
                  onChange={(v) => setTexts((prev) => prev.map((x, j) => (j === i ? v : x)))}
                />
                {lineIssues.map((x) => <div key={x.kind} className={`issue ${x.severity}`}>{x.message}</div>)}
                {texts[i] !== line.translated && !locked && (
                  <button className="link small" onClick={() => setTexts((prev) => prev.map((x, j) => (j === i ? line.translated : x)))}>Undo edit</button>
                )}
              </div>
              <span className="len">
                {o} → {t}
                {o > 0 && <small>{t >= o ? "+" : ""}{Math.round(((t - o) / o) * 100)}%</small>}
              </span>
            </div>
          );
        })}
      </div>
    </main>
  );
}
