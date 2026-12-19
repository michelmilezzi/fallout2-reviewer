// Search engine and link preview tags, robots.txt and sitemap.xml.
// Only the sign-in page (/) and /privacy are public; every other path needs a
// session, so it is kept out of search results.

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export const SITE_NAME = "Mr. Handy";
export const SITE_TITLE = "Mr. Handy · Fallout 2 pt-BR translation review";
export const SITE_DESCRIPTION =
  "Help review the Brazilian Portuguese (pt-BR) fan translation of Fallout 2: read the original and translated game text side by side, fix what reads wrong and send it as a pull request.";
/** Served from web/public, so its URL is stable across builds. 1200x630 for link previews. */
export const OG_IMAGE = "/og-image.png";

/** Paths that search engines may index. Everything else gets noindex. */
export const PUBLIC_PATHS = ["/", "/privacy"];

export const isPublicPath = (path: string) => PUBLIC_PATHS.includes(path);

/** Tags for the <head> of the web app's index.html, for the requested path. */
export function seoHead(origin: string, path: string, gaMeasurementId?: string): string {
  const tags: string[] = [];
  if (isPublicPath(path)) {
    const url = `${origin}${path}`;
    const image = `${origin}${OG_IMAGE}`;
    tags.push(
      `<link rel="canonical" href="${escape(url)}" />`,
      `<meta property="og:type" content="website" />`,
      `<meta property="og:site_name" content="${escape(SITE_NAME)}" />`,
      `<meta property="og:title" content="${escape(SITE_TITLE)}" />`,
      `<meta property="og:description" content="${escape(SITE_DESCRIPTION)}" />`,
      `<meta property="og:url" content="${escape(url)}" />`,
      `<meta property="og:image" content="${escape(image)}" />`,
      `<meta property="og:image:width" content="1200" />`,
      `<meta property="og:image:height" content="630" />`,
      `<meta property="og:image:alt" content="Mister Handy robot next to the words Speak the wasteland" />`,
      `<meta property="og:locale" content="en_US" />`,
      `<meta property="og:locale:alternate" content="pt_BR" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta name="twitter:title" content="${escape(SITE_TITLE)}" />`,
      `<meta name="twitter:description" content="${escape(SITE_DESCRIPTION)}" />`,
      `<meta name="twitter:image" content="${escape(image)}" />`,
    );
  } else {
    tags.push(`<meta name="robots" content="noindex, nofollow" />`);
  }
  if (gaMeasurementId) tags.push(`<meta name="ga-measurement-id" content="${escape(gaMeasurementId)}" />`);
  return tags.join("\n    ");
}

/** Puts the tags in front of </head> of the built index.html. */
export function renderIndex(template: string, origin: string, path: string, gaMeasurementId?: string): string {
  return template.replace("</head>", `    ${seoHead(origin, path, gaMeasurementId)}\n  </head>`);
}

export function robotsTxt(origin: string): string {
  return `User-agent: *
Disallow: /api/
Disallow: /auth/
Allow: /

Sitemap: ${origin}/sitemap.xml
`;
}

export function sitemapXml(origin: string): string {
  const urls = PUBLIC_PATHS.map((path) => `  <url><loc>${escape(`${origin}${path}`)}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}
