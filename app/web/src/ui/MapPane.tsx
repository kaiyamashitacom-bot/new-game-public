// 地図の <canvas> と MapView をつなぐ React の部品。
// PixiJS は片付けのときに WebGL の文脈を捨てる (loseContext) ので、<canvas> は作るたびに新しくする
// (React の StrictMode で 2 回作られても、前の文脈を使い回さない)。
import { useEffect, useRef } from 'react';
import { MapView, type MapViewOptions } from '../map/MapView';

type Props = {
  options: Omit<MapViewOptions, 'chunkSize'>;
  onReady: (view: MapView | undefined) => void;
};

export function MapPane({ options, onReady }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const opts = useRef(options);
  const ready = useRef(onReady);
  useEffect(() => {
    opts.current = options;
    ready.current = onReady;
  });

  useEffect(() => {
    let view: MapView | undefined;
    let cancelled = false;
    const canvas = document.createElement('canvas');
    canvas.className = 'map-canvas';
    host.current!.appendChild(canvas);
    MapView.create(canvas, {
      chunkSize: 25,
      onCellTap: (...a) => opts.current.onCellTap?.(...a),
      onCellLongPress: (...a) => opts.current.onCellLongPress?.(...a),
      onBox: (...a) => opts.current.onBox?.(...a),
      boxMode: () => opts.current.boxMode?.() ?? false,
      traceMode: () => opts.current.traceMode?.() ?? false,
      onTrace: (...a) => opts.current.onTrace?.(...a),
      onViewChunks: (...a) => opts.current.onViewChunks?.(...a),
    }).then(
      (v) => {
        if (cancelled) {
          v.destroy();
          return;
        }
        view = v;
        ready.current(v);
      },
      (e: unknown) => console.error(e),
    );
    return () => {
      cancelled = true;
      if (view) ready.current(undefined);
      view?.destroy();
      canvas.remove();
    };
  }, []);

  return <div ref={host} className="map-host" />;
}
