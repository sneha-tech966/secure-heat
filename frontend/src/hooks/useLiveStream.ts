import { useEffect, useRef } from 'react';

export function useLiveStream(onEvent: () => void, enabled = true, fallbackPollMs = 5000): void {
  const cbRef = useRef(onEvent);
  cbRef.current = onEvent;

  useEffect(() => {
    if (!enabled) return;
    let pollId: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (pollId !== null) return;
      pollId = setInterval(() => cbRef.current(), fallbackPollMs);
    };

    if (typeof EventSource === 'undefined') {
      startPolling();
      return () => { if (pollId !== null) clearInterval(pollId); };
    }

    const es = new EventSource('/api/events/stream', { withCredentials: true });
    const handler = () => cbRef.current();
    es.addEventListener('telemetry', handler);
    es.addEventListener('security_event', handler);
    es.onerror = () => {
      es.close();
      startPolling();
    };

    return () => {
      es.close();
      if (pollId !== null) clearInterval(pollId);
    };
  }, [enabled, fallbackPollMs]);
}
