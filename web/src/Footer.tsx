import { StarLink, useStars } from "./stars.tsx";

export const GOG_URL = "https://www.gog.com/en/game/fallout_2";
export const STEAM_URL = "https://store.steampowered.com/app/38410/Fallout_2_A_Post_Nuclear_Role_Playing_Game/";

/** Copyright notice, star links and store links, shown at the bottom of every page (the server's privacy page has its own copy). */
export function Footer() {
  const stars = useStars();
  return (
    <footer className="site-footer">
      <p className="footer-title">Copyright</p>
      <p>
        Fallout® 2 is a trademark of Bethesda Softworks LLC. All rights to the game belong to their owners. Fallout 2 was
        originally developed by Black Isle Studios and published by Interplay Entertainment. This is an unofficial fan
        translation project, not affiliated with or endorsed by Bethesda or Interplay.
      </p>
      {stars.length > 0 && (
        <p className="footer-stars">
          <span>Open source on GitHub</span>
          {stars.map((repo) => (
            <StarLink key={repo.name} repo={repo} />
          ))}
        </p>
      )}
      <p className="footer-links">
        Get Fallout 2 on{" "}
        <a href={GOG_URL} target="_blank" rel="noopener">GOG</a>
        {" · "}
        <a href={STEAM_URL} target="_blank" rel="noopener">Steam</a>
      </p>
    </footer>
  );
}
