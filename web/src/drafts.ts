// Drafts kept in this browser only: Wanderers cannot save on the server, and
// anyone's unsaved edits survive a reload or signing in with Google.

const PREFIX = "ludovico-draft:";

export interface Draft {
  texts: string[];
  savedAt: string;
}

export function loadDraft(path: string, lineCount: number): Draft | null {
  try {
    const draft = JSON.parse(localStorage.getItem(PREFIX + path) ?? "null") as Draft | null;
    return draft && Array.isArray(draft.texts) && draft.texts.length === lineCount ? draft : null;
  } catch {
    return null;
  }
}

export function saveDraft(path: string, texts: string[]) {
  try {
    localStorage.setItem(PREFIX + path, JSON.stringify({ texts, savedAt: new Date().toISOString() }));
  } catch {
    // storage full or disabled: the draft is simply not kept
  }
}

export function clearDraft(path: string) {
  localStorage.removeItem(PREFIX + path);
}

/** Paths with a draft, most recent first. */
export function draftPaths(): string[] {
  const out: { path: string; at: string }[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    try {
      out.push({ path: key.slice(PREFIX.length), at: (JSON.parse(localStorage.getItem(key)!) as Draft).savedAt ?? "" });
    } catch {
      // ignore broken entries
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).map((d) => d.path);
}
