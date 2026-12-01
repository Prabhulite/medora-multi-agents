import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { MapHandle } from './PhaserMap';
import type { ServerMessage, WorldState } from '../types';
import type { WorldHook } from '../useWorld';

/** Connects a map instance to the live world: animation events go straight to the scene; state is re-synced on change. */
export function useSceneBridge(mapRef: RefObject<MapHandle | null>, world: WorldState | null, subscribe: WorldHook['subscribe']) {
  const pending = useRef<ServerMessage[]>([]);

  const apply = useCallback((msg: ServerMessage) => {
    const scene = mapRef.current?.scene();
    if (!scene) { if (msg.type === 'move') pending.current.push(msg); return; }
    switch (msg.type) {
      case 'move': scene.moveAgent(msg.agent_id, msg.path, msg.duration_ms); break;
      case 'speech': scene.say(msg.agent_id, msg.text, msg.ai); break;
      case 'api': scene.apiPacket(msg.call.agent_id, msg.call.ok); break;
      case 'document': scene.handDocument(msg.from, msg.patient_id, msg.document.icon, msg.document.title); break;
      case 'step': if (['PASS', 'FAIL', 'BLOCKED'].includes(msg.result.status)) scene.popResult(msg.result.agent_id, msg.result.status); break;
      case 'remove': scene.removeAgent(msg.agent_id); break;
      case 'time': scene.setSpeed(msg.speed); scene.setPaused(msg.paused); break;
      default: break;
    }
  }, [mapRef]);

  useEffect(() => subscribe(apply), [subscribe, apply]);

  const onReady = useCallback(() => {
    const scene = mapRef.current?.scene();
    if (!scene || !world) return;
    scene.syncAgents(world.agents);
    scene.setSpeed(world.speed);
    const q = pending.current; pending.current = [];
    q.forEach(apply);
  }, [mapRef, world, apply]);

  useEffect(() => {
    const scene = mapRef.current?.scene();
    if (!scene || !world) return;
    scene.syncAgents(world.agents);
    const rooms = [...new Set(world.agents.filter((a) => !a.is_patient && (a.status === 'WORKING' || a.status === 'BUSY')).map((a) => a.room).filter(Boolean))] as string[];
    scene.highlightRooms(rooms);
  }, [mapRef, world?.agents]); // eslint-disable-line react-hooks/exhaustive-deps

  return { onReady };
}
