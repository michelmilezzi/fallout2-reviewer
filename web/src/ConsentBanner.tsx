import { useState } from "react";
import { measurementId, saveConsent, storedConsent } from "./analytics.ts";

/** Asks once whether Google Analytics may run. Shown only when GA_MEASUREMENT_ID is set on the server. */
export function ConsentBanner() {
  const [open, setOpen] = useState(() => !!measurementId && !storedConsent());
  if (!open) return null;
  const choose = (value: "granted" | "denied") => {
    saveConsent(value);
    setOpen(false);
  };
  return (
    <aside className="consent" role="region" aria-label="Analytics">
      <p>
        Mr. Handy would like to count visits with Google Analytics to learn which pages are used. No ads, and nothing you
        type is sent. <a href="/privacy">Privacy</a>
      </p>
      <div className="consent-actions">
        <button className="button primary" onClick={() => choose("granted")}>Allow</button>
        <button className="button" onClick={() => choose("denied")}>No thanks</button>
      </div>
    </aside>
  );
}
