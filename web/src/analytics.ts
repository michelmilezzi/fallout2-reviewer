// Google Analytics 4, only when the server sets GA_MEASUREMENT_ID (it adds a
// <meta name="ga-measurement-id"> to index.html) and only after the visitor
// allows it. Until then gtag.js is not loaded at all, so no cookie is set and
// nothing is sent to Google. Page views of the pushState router are picked up
// by GA4's enhanced measurement ("page changes based on browser history").

export type Consent = "granted" | "denied";

/** Also read by the server's /privacy page, which can clear it. */
const KEY = "ludovico.analytics";

export const measurementId = document.querySelector<HTMLMetaElement>('meta[name="ga-measurement-id"]')?.content || undefined;

export function storedConsent(): Consent | undefined {
  try {
    const value = localStorage.getItem(KEY);
    return value === "granted" || value === "denied" ? value : undefined;
  } catch {
    return undefined;
  }
}

export function saveConsent(value: Consent) {
  try {
    localStorage.setItem(KEY, value);
  } catch {
    // Private mode without storage: the choice holds for this page only.
  }
  if (value === "granted") loadAnalytics();
}

declare global {
  interface Window {
    dataLayer: unknown[];
  }
}

let loaded = false;

export function loadAnalytics() {
  if (!measurementId || loaded) return;
  loaded = true;
  window.dataLayer = window.dataLayer || [];
  // gtag.js expects the arguments object itself, not an array.
  function gtag(..._args: unknown[]) {
    window.dataLayer.push(arguments);
  }
  gtag("consent", "default", {
    analytics_storage: "granted",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });
  gtag("js", new Date());
  gtag("config", measurementId, { allow_google_signals: false, allow_ad_personalization_signals: false });
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  document.head.appendChild(script);
}

if (storedConsent() === "granted") loadAnalytics();
