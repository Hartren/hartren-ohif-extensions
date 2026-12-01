/**
 * Stand-in for `@ohif/core` in unit tests. It has the same subscribe / broadcast behaviour as the
 * real `PubSubService` (platform/core/src/services/_shared/pubSubServiceInterface.ts).
 */
let nextListenerId = 0;

export class PubSubService {
  EVENTS: Record<string, string>;
  listeners: Record<string, Array<{ id: string; callback: (data: unknown) => void }> | undefined> = {};

  constructor(EVENTS: Record<string, string>) {
    this.EVENTS = EVENTS;
  }

  _isValidEvent(eventName: string): boolean {
    return Object.values(this.EVENTS).includes(eventName);
  }

  subscribe(eventName: string, callback: (data: unknown) => void) {
    if (!this._isValidEvent(eventName)) {
      throw new Error(`Event ${eventName} not supported.`);
    }
    const id = String(nextListenerId++);
    (this.listeners[eventName] ??= []).push({ id, callback });
    return {
      unsubscribe: () => {
        this.listeners[eventName] = (this.listeners[eventName] ?? []).filter(listener => listener.id !== id);
      },
    };
  }

  _broadcastEvent(eventName: string, callbackProps: unknown): void {
    (this.listeners[eventName] ?? []).forEach(listener => listener.callback(callbackProps));
  }
}
