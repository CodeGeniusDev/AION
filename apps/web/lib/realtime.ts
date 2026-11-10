export type RealtimeConnectionState = "live" | "reconnecting" | "offline";

export type RealtimeEventName =
  | "connected"
  | "task.updated"
  | "approval.created"
  | "approval.updated"
  | "alert.created"
  | "alert.updated"
  | "agent.status"
  | "health.changed"
  | "bridge.status"
  | "workflow.run.updated"
  | "schedule.fired"
  | "memory.written"
  | "conversation.updated"
  | "resync";

export interface RealtimeEvent<T = Record<string, unknown>> {
  id?: string;
  type: RealtimeEventName;
  data: T;
}

type EventHandler = (event: RealtimeEvent) => void;

interface RealtimeClientOptions {
  url: string;
  onStateChange: (state: RealtimeConnectionState) => void;
}

const EVENT_NAMES: RealtimeEventName[] = [
  "connected",
  "task.updated",
  "approval.created",
  "approval.updated",
  "alert.created",
  "alert.updated",
  "agent.status",
  "health.changed",
  "bridge.status",
  "workflow.run.updated",
  "schedule.fired",
  "memory.written",
  "conversation.updated",
  "resync",
];

export class RealtimeClient {
  private source: EventSource | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lastEventId: string | null = null;
  private attempt = 0;
  private stopped = true;
  private paused = false;
  private readonly handlers = new Map<RealtimeEventName, Set<EventHandler>>();

  constructor(private readonly options: RealtimeClientOptions) {}

  start() {
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    this.clearReconnectTimer();
    this.source?.close();
    this.source = null;
    this.options.onStateChange("offline");
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) {
      this.source?.close();
      this.source = null;
      this.clearReconnectTimer();
      return;
    }
    if (!this.stopped) this.connect();
  }

  subscribe(type: RealtimeEventName, handler: EventHandler) {
    const handlers = this.handlers.get(type) ?? new Set<EventHandler>();
    handlers.add(handler);
    this.handlers.set(type, handlers);
    return () => handlers.delete(handler);
  }

  private connect() {
    if (this.stopped || this.paused || typeof window === "undefined") return;
    if (!("EventSource" in window)) {
      this.options.onStateChange("offline");
      return;
    }

    this.clearReconnectTimer();
    this.source?.close();
    const url = new URL(this.options.url, window.location.origin);
    if (this.lastEventId) url.searchParams.set("last_event_id", this.lastEventId);

    const source = new EventSource(url.toString());
    this.source = source;
    source.onopen = () => {
      this.attempt = 0;
      this.options.onStateChange("live");
    };
    source.onerror = () => {
      source.close();
      if (this.source === source) this.source = null;
      if (this.stopped || this.paused) return;
      this.options.onStateChange("reconnecting");
      const delay = Math.min(30_000, 500 * 2 ** this.attempt);
      this.attempt += 1;
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
      if (this.attempt >= 6) this.options.onStateChange("offline");
    };

    for (const type of EVENT_NAMES) {
      source.addEventListener(type, (rawEvent) => {
        const event = rawEvent as MessageEvent<string>;
        if (event.lastEventId) this.lastEventId = event.lastEventId;
        let data: Record<string, unknown> = {};
        try {
          data = event.data ? JSON.parse(event.data) : {};
        } catch {
          return;
        }
        const payload: RealtimeEvent = {
          id: event.lastEventId || undefined,
          type,
          data,
        };
        this.handlers.get(type)?.forEach((handler) => handler(payload));
      });
    }
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }
}
