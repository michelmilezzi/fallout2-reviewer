import { useEffect, useState } from "react";
import { api, type StarredRepo } from "./api.ts";

// One request per page load, shared by the footer and the sign-in page.
let pending: Promise<StarredRepo[]> | null = null;

export function useStars(): StarredRepo[] {
  const [repos, setRepos] = useState<StarredRepo[]>([]);
  useEffect(() => {
    pending ??= api.stars().catch(() => []);
    let live = true;
    pending.then((r) => live && setRepos(r));
    return () => {
      live = false;
    };
  }, []);
  return repos;
}

/** "★ Star fallout2-ptbr 12": opens the repo on GitHub, where the visitor presses Star. */
export function StarLink({ repo, text }: { repo: StarredRepo; text?: string }) {
  const short = repo.name.split("/")[1];
  const count = repo.stars === null ? "" : `, ${repo.stars.toLocaleString()} ${repo.stars === 1 ? "star" : "stars"}`;
  return (
    <a className="star-link" href={repo.url} target="_blank" rel="noopener" aria-label={`Star ${repo.name} on GitHub${count}`}>
      <span className="star-icon" aria-hidden="true">★</span>
      <span>{text ?? `Star ${short}`}</span>
      {repo.stars !== null && <span className="star-count" aria-hidden="true">{repo.stars.toLocaleString()}</span>}
    </a>
  );
}
