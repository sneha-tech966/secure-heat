import { EventEmitter } from 'node:events';

export type LiveEventType = 'telemetry' | 'security_event';

export interface LiveEvent {
  type: LiveEventType;
  data: Record<string, unknown>;
}

class LiveEventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(200);
  }

  publish(type: LiveEventType, data: Record<string, unknown>): void {
    this.emitter.emit('live', { type, data } satisfies LiveEvent);
  }

  subscribe(listener: (ev: LiveEvent) => void): () => void {
    this.emitter.on('live', listener);
    return () => {
      this.emitter.off('live', listener);
    };
  }
}

export const liveBus = new LiveEventBus();
