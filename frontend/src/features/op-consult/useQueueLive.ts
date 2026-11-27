import { useEffect, useRef } from 'react';
import { PORTAL } from '../../lib/api';

const API_URL = import.meta.env.VITE_API_URL || '/api';

/**
 * Calls `onChange` as soon as the OP queue changes anywhere (check-in, start, prescription saved, check-out),
 * using the server's live stream; also when the tab comes back into view. EventSource reconnects by itself
 * after a network drop, and `onChange` runs on every reconnect so nothing missed while offline is lost.
 */
export function useQueueLive(onChange: () => void) {
  const callback = useRef(onChange);
  callback.current = onChange;

  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return undefined;
    let source: EventSource | null = null;
    let connectedOnce = false;
    const fire = () => callback.current();
    const open = () => {
      source = new EventSource(`${API_URL}/visits/queue-stream?portal=${PORTAL}`, { withCredentials: true });
      source.addEventListener('queue', fire);
      source.addEventListener('hello', () => { if (connectedOnce) fire(); connectedOnce = true; });
    };
    open();
    const onVisible = () => { if (document.visibilityState === 'visible') fire(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', fire);
    return () => {
      source?.close();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', fire);
    };
  }, []);
}
