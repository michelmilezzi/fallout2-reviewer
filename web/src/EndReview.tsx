import { useState } from "react";
import { api } from "./api.ts";

/** End review button: opens one pull request with every file marked in the session. */
export function EndReviewButton({ markedCount, disabled, disabledReason, onDone, onError }: {
  markedCount: number;
  disabled?: boolean;
  disabledReason?: string;
  /** Called with the result; when given with onError, the caller shows the outcome itself. */
  onDone?: (result: { prUrl: string; files: number }) => void;
  onError?: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ prUrl: string; files: number } | null>(null);
  const [error, setError] = useState("");

  const end = async () => {
    if (!confirm(`Open a pull request with the ${markedCount} file${markedCount === 1 ? "" : "s"} marked as reviewed?`)) return;
    setBusy(true);
    setError("");
    try {
      const r = await api.endReview();
      setResult(r);
      onDone?.(r);
    } catch (e) {
      setError((e as Error).message);
      onError?.((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="end-review">
      <button className="button" onClick={end} disabled={busy || disabled || markedCount === 0} title={disabledReason}>
        {busy ? "Opening pull request…" : `End review (${markedCount})`}
      </button>
      {result && !onError && (
        <span className="notice ok">
          Pull request opened with {result.files} files: <a href={result.prUrl} target="_blank" rel="noreferrer">{result.prUrl}</a>
        </span>
      )}
      {error && !onError && <span className="notice error">{error}</span>}
    </span>
  );
}
