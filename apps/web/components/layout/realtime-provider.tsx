"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { RealtimeClient, type RealtimeConnectionState, type RealtimeEvent, type RealtimeEventName } from "@/lib/realtime";

interface RealtimeValue {
  state: RealtimeConnectionState;
  subscribe: (type: RealtimeEventName, handler: (event: RealtimeEvent) => void) => () => void;
}

const RealtimeContext = createContext<RealtimeValue | null>(null);

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<RealtimeConnectionState>("offline");
  const clientRef = useRef<RealtimeClient | null>(null);

  if (!clientRef.current) {
    clientRef.current = new RealtimeClient({
      url: `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"}/api/stream`,
      onStateChange: setState,
    });
  }

  useEffect(() => {
    const client = clientRef.current!;
    client.start();
    const onVisibilityChange = () => client.setPaused(document.hidden);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      client.stop();
    };
  }, []);

  const subscribe = useCallback(
    (type: RealtimeEventName, handler: (event: RealtimeEvent) => void) =>
      clientRef.current!.subscribe(type, handler),
    [],
  );
  const value = useMemo(() => ({ state, subscribe }), [state, subscribe]);

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime() {
  const context = useContext(RealtimeContext);
  if (!context) throw new Error("useRealtime must be used inside RealtimeProvider");
  return context;
}

export function useRealtimeStatus() {
  return useRealtime().state;
}
