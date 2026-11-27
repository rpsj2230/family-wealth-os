'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * A note shown on one line. When it does not fit (it is longer than the line, or has more than one line), "Read more" opens the
 * whole note and "Show less" folds it back. The check runs again when the width changes (a phone turned, the window resized).
 */
export function OneLineNote({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(text.includes('\n'));
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      if (open) return;
      setMore(text.includes('\n') || el.scrollWidth > el.clientWidth + 1);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);
  return (
    <span className={`oneline-note${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`}>
      <span ref={ref} className="oneline-text" title={open ? undefined : text}>
        {text}
      </span>
      {(more || open) && (
        <button
          type="button"
          className="linkbtn oneline-more"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? 'Show less' : 'Read more'}
        </button>
      )}
    </span>
  );
}
