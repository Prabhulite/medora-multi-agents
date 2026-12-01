import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import Phaser from 'phaser';
import { IsoScene, type SceneCallbacks } from './IsoScene';
import type { HospitalMapData } from '../types';

export interface MapHandle { scene: () => IsoScene | null }

interface Props extends SceneCallbacks { map: HospitalMapData }

export const PhaserMap = forwardRef<MapHandle, Props>(function PhaserMap({ map, onSelectAgent, onSelectRoom, onReady, onUserPan }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const game = useRef<Phaser.Game | null>(null);
  const callbacks = useRef<SceneCallbacks>({ onSelectAgent, onSelectRoom, onReady, onUserPan });
  callbacks.current = { onSelectAgent, onSelectRoom, onReady, onUserPan };

  useImperativeHandle(ref, () => ({
    scene: () => {
      const s = game.current?.scene.getScene('hospital') as IsoScene | undefined;
      return s && s.ready ? s : null;
    },
  }));

  useEffect(() => {
    if (!host.current) return;
    const scene = new IsoScene();
    const g = new Phaser.Game({
      type: Phaser.AUTO, parent: host.current, backgroundColor: '#7fb069',
      scale: { mode: Phaser.Scale.RESIZE, width: host.current.clientWidth, height: host.current.clientHeight },
      render: { antialias: true }, scene: [],
    });
    g.scene.add('hospital', scene, true, {
      map,
      callbacks: {
        onSelectAgent: (id: string) => callbacks.current.onSelectAgent(id),
        onSelectRoom: (id: string) => callbacks.current.onSelectRoom(id),
        onReady: () => callbacks.current.onReady?.(),
        onUserPan: () => callbacks.current.onUserPan?.(),
      },
    });
    game.current = g;
    return () => { g.destroy(true); game.current = null; };
  }, [map]);

  return <div ref={host} className="w-full h-full overflow-hidden" />;
});
