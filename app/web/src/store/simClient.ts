// Worker との窓口。画面のほかの所は Worker を直接さわらず、ここを通す (段階 3 でサーバーに差し替える所)。
import type { FromWorker, ToWorker } from '../worker/protocol';

type Listener = (m: FromWorker) => void;

export class SimClient {
  private worker: Worker;
  private listeners = new Set<Listener>();

  constructor() {
    this.worker = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      for (const l of this.listeners) l(ev.data);
    };
    this.worker.onerror = (ev) => {
      for (const l of this.listeners) l({ type: 'error', message: ev.message || 'Worker のエラー' });
    };
  }

  send(m: ToWorker): void {
    this.worker.postMessage(m);
  }

  on(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  dispose(): void {
    this.worker.terminate();
    this.listeners.clear();
  }
}
