import { useEffect, useRef, useState } from "react";
import type { RunEvent, RunState, RunSummary } from "@skynet/shared";

type ServerMessage =
  | { type: "snapshot"; state: RunState; events: RunEvent[] }
  | { type: "event"; event: RunEvent }
  | { type: "state"; state: RunState };

/** Polls the run list so new `skynet run` invocations appear automatically. */
export function useRuns(): RunSummary[] {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch("/api/runs");
        if (res.ok && active) setRuns((await res.json()) as RunSummary[]);
      } catch {
        // server restarting; keep the last list
      }
    };
    void load();
    const timer = setInterval(load, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  return runs;
}

/** Subscribes to one run over WebSocket; events are deduped by seq. */
export function useRun(runId: string | null): { state: RunState | null; events: RunEvent[] } {
  const [state, setState] = useState<RunState | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const lastSeq = useRef(-1);

  useEffect(() => {
    if (!runId) return;
    setState(null);
    setEvents([]);
    lastSeq.current = -1;

    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${protocol}://${location.host}/ws`);
    socket.onopen = () => socket.send(JSON.stringify({ type: "subscribe", runId }));
    socket.onmessage = (raw) => {
      const message = JSON.parse(String(raw.data)) as ServerMessage;
      if (message.type === "snapshot") {
        setState(message.state);
        setEvents(message.events);
        lastSeq.current = message.events.at(-1)?.seq ?? -1;
      } else if (message.type === "event") {
        if (message.event.seq > lastSeq.current) {
          lastSeq.current = message.event.seq;
          setEvents((prev) => [...prev, message.event]);
        }
      } else if (message.type === "state") {
        setState(message.state);
      }
    };
    return () => socket.close();
  }, [runId]);

  return { state, events };
}
