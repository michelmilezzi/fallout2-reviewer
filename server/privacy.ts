// The privacy page Google's sign-in setup asks for (Branding > privacy policy link).
// Plain server-rendered HTML so it works without the web app and without signing in.

import type { Config } from "./config.ts";
import { SITE_NAME } from "./seo.ts";

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function privacyPage(config: Config, origin?: string): string {
  const issues = config.content.kind === "github" ? `https://github.com/${config.content.repo}/issues` : undefined;
  const contact = issues
    ? `open an issue at <a href="${escape(issues)}">${escape(issues)}</a>`
    : "contact the project owner";
  const analytics = `
<h2>Analytics</h2>
<p>If you allow it on the banner at the bottom of the page, the site uses Google Analytics to count visits and see which pages are used.
Google then sets its own cookies (<code>_ga</code> and <code>_ga_*</code>, kept up to two years) and receives the pages you open, your browser, device and approximate location, and your IP address, which Google Analytics does not store.
Your name, email address and the text you edit are never sent. Ads and Google signals are turned off.
If you decline, Google Analytics is not loaded at all. See <a href="https://policies.google.com/technologies/partner-sites">how Google uses this data</a>.</p>
<p>Your choice: <strong id="analytics-choice">not made yet</strong>. <button type="button" id="analytics-reset">Ask me again</button> <span id="analytics-done" hidden>The banner shows again on your next visit, and Google Analytics stays off until you allow it.</span></p>
<script>
  (function () {
    var key = "ludovico.analytics";
    var label = { granted: "allowed", denied: "declined" };
    var show = function () { document.getElementById("analytics-choice").textContent = label[localStorage.getItem(key)] || "not made yet"; };
    show();
    document.getElementById("analytics-reset").onclick = function () {
      localStorage.removeItem(key);
      show();
      document.getElementById("analytics-done").hidden = false;
    };
  })();
</script>
`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacy · ${SITE_NAME}</title>
<meta name="description" content="What the Fallout 2 pt-BR translation review site stores about you, which cookies it uses and how to have your data removed.">
${origin ? `<link rel="canonical" href="${escape(`${origin}/privacy`)}">\n` : ""}<style>
  body { max-width: 40em; margin: 6vh auto; padding: 0 20px; font: 17px/1.55 Georgia, serif; color: #1d1d1b; background: #f6f5f1; }
  h1 { font-size: 32px; margin: 0 0 16px; }
  h2 { font-size: 20px; margin: 28px 0 8px; }
  a { color: #2f6b3a; }
  footer { margin-top: 48px; padding-top: 16px; border-top: 1px solid #dcd9cf; font: 13px/1.5 system-ui, sans-serif; color: #6b6a64; text-align: center; }
  footer p { margin: 0 0 6px; }
  @media (prefers-color-scheme: dark) { footer { border-color: #3a3c37; color: #a3a29b; } }
  @media (prefers-color-scheme: dark) { body { color: #e9e8e3; background: #171816; } a { color: #6fbf7b; } }
</style>
</head>
<body>
<h1>Privacy</h1>
<p>This site helps volunteers review a fan translation. It keeps as little as it can.</p>

<h2>Signing in with Google</h2>
<p>When you sign in with Google, the site receives your Google account id, your name and your email address, and stores them to recognize you next time.
It asks for nothing else and cannot read your mail, files or contacts.</p>
<ul>
  <li><strong>Your name is public</strong> on the pull requests you submit, in their title and as the author of their commit.</li>
  <li><strong>Your email address is never published</strong>. Commits use a made-up address instead.</li>
  <li>Your edits are stored until they are submitted as a pull request, which is public.</li>
</ul>

<h2>Without signing in</h2>
<p>Wanderers have no account. Drafts stay in your own browser and are never sent to the site.</p>

<h2>Cookies</h2>
<p>One cookie keeps you signed in. A short-lived one protects the sign-in step. ${config.gaMeasurementId ? "There are no ads." : "There are no ads or trackers."}</p>
${config.gaMeasurementId ? analytics : ""}
<h2>Removing your data</h2>
<p>To have your account and stored edits deleted, ${contact}. Pull requests that were already submitted stay part of the public history of the translation.</p>
<footer>
<p>Copyright</p>
<p>Fallout® 2 is a trademark of Bethesda Softworks LLC. All rights to the game belong to their owners. Fallout 2 was originally developed by Black Isle Studios and published by Interplay Entertainment. This is an unofficial fan translation project, not affiliated with or endorsed by Bethesda or Interplay.</p>
<p>Get Fallout 2 on <a href="https://www.gog.com/en/game/fallout_2" target="_blank" rel="noopener">GOG</a> · <a href="https://store.steampowered.com/app/38410/Fallout_2_A_Post_Nuclear_Role_Playing_Game/" target="_blank" rel="noopener">Steam</a></p>
</footer>
</body>
</html>
`;
}
