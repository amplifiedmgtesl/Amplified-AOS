"use client";

import { useCallback, useState } from "react";

/**
 * Position / specialty / shift. Plain text until clicked, then the real
 * dropdown — every person has two lines (#125), and mounting six full dropdowns
 * each would crawl on a big day. `follows` mutes a line 2 that's the same as
 * line 1.
 */
export function LazyPick({ value, text, options, blank, onChange, disabled, missing, follows, ariaLabel, title }: {
  value: string; text: string; options: { id: string; name: string }[];
  /** Label of the empty choice; leave out when the cell can't be blank. */
  blank?: string;
  onChange: (v: string) => void;
  disabled?: boolean; missing?: boolean; follows?: boolean; ariaLabel: string; title?: string;
}) {
  const [active, setActive] = useState(false);
  const open = useCallback((el: HTMLSelectElement | null) => {
    if (!el) return;
    el.focus();
    try { el.showPicker(); } catch { /* older browser: one more click opens it */ }
  }, []);
  return (
    <>
      {active && !disabled ? (
        <select ref={open} className="input-tight" aria-label={ariaLabel} value={value}
          onChange={(e) => { onChange(e.target.value); setActive(false); }}
          onBlur={() => setActive(false)}>
          {(blank !== undefined || !value) && <option value="">{blank ?? ""}</option>}
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      ) : (
        <button type="button" className={`cell-pick hide-print${missing ? " is-missing" : ""}${follows ? " is-following" : ""}`}
          disabled={disabled} onClick={() => setActive(true)} title={title} aria-label={`${ariaLabel}: ${text || "not set"}`}>
          {text || blank || "—"}
        </button>
      )}
      <span className="print-time">{text}</span>
    </>
  );
}
