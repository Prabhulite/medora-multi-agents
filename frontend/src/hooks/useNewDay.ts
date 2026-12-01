import { useEffect, useRef } from 'react';

/** Today's date on this computer as YYYY-MM-DD. */
export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Calls `onNewDay(newDay, previousDay)` when the date changes while a screen stays open (e.g. a queue left running
 * overnight). Checked every 30 seconds and whenever the tab becomes visible again.
 */
export function useNewDay(onNewDay: (newDay: string, previousDay: string) => void) {
  const callback = useRef(onNewDay);
  callback.current = onNewDay;
  useEffect(() => {
    let day = localToday();
    const check = () => {
      const now = localToday();
      if (now !== day) { const previous = day; day = now; callback.current(now, previous); }
    };
    const timer = window.setInterval(check, 30_000);
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', check);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', check); };
  }, []);
}
