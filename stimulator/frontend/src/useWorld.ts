import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { worldSocket } from './api';
import type { ScreenFrame, ServerMessage, WorldState } from './types';

type Listener = (msg: ServerMessage) => void;

function reducer(state: WorldState | null, msg: ServerMessage): WorldState | null {
  if (msg.type === 'world') { const { type: _t, ...rest } = msg; return rest; }
  if (!state) return state;
  switch (msg.type) {
    case 'feed': return { ...state, feed: [...state.feed.slice(-400), msg.entry] };
    case 'agent': {
      const exists = state.agents.some((a) => a.id === msg.agent.id);
      return { ...state, agents: exists ? state.agents.map((a) => (a.id === msg.agent.id ? msg.agent : a)) : [...state.agents, msg.agent] };
    }
    case 'remove': return { ...state, agents: state.agents.filter((a) => a.id !== msg.agent_id) };
    case 'journey': {
      const exists = state.journeys.some((j) => j.run_id === msg.journey.run_id);
      return { ...state, journeys: exists ? state.journeys.map((j) => (j.run_id === msg.journey.run_id ? msg.journey : j)) : [...state.journeys, msg.journey] };
    }
    case 'approval': {
      const exists = state.approvals.some((a) => a.id === msg.approval.id);
      return { ...state, approvals: exists ? state.approvals.map((a) => (a.id === msg.approval.id ? msg.approval : a)) : [...state.approvals, msg.approval] };
    }
    case 'staff': return { ...state, staff: [...state.staff.filter((s) => s.id !== msg.staff.id), msg.staff] };
    case 'time': return { ...state, speed: msg.speed, paused: msg.paused };
    case 'settings': return { ...state, settings: msg.settings };
    case 'incident': return { ...state, incidents: [...(state.incidents ?? []).slice(-39), msg.incident] };
    default: return state;
  }
}

export function useWorld() {
  const [world, dispatch] = useReducer(reducer, null);
  const [connected, setConnected] = useState(false);
  const listeners = useRef(new Set<Listener>());
  // live Medora screens: kept outside React state (frames arrive several times a second) + a light re-render tick
  const screens = useRef<Record<string, ScreenFrame>>({});
  const [screenTick, setScreenTick] = useState(0);
  const tickPending = useRef(false);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let retry: ReturnType<typeof setTimeout>;
    const connect = () => {
      ws = worldSocket();
      ws.onopen = () => setConnected(true);
      ws.onclose = () => { setConnected(false); if (!closed) retry = setTimeout(connect, 1500); };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data) as ServerMessage;
        if (msg.type === 'screen') {
          screens.current[msg.agent_id] = { data: msg.data, url: msg.url, banner: msg.banner, ts: msg.ts };
          if (!tickPending.current) {
            tickPending.current = true;
            requestAnimationFrame(() => { tickPending.current = false; setScreenTick((n) => n + 1); });
          }
          return;
        }
        dispatch(msg);
        listeners.current.forEach((l) => l(msg));
      };
    };
    connect();
    return () => { closed = true; clearTimeout(retry); ws?.close(); };
  }, []);

  const subscribe = useCallback((fn: Listener) => {
    listeners.current.add(fn);
    return () => { listeners.current.delete(fn); };
  }, []);

  return { world, connected, subscribe, screens: screens.current, screenTick };
}

export type WorldHook = ReturnType<typeof useWorld>;
