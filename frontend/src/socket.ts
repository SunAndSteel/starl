import type { ConnectionState, MonitorSnapshot } from "./types";

type SocketOptions = {
  url: string;
  onMessage(snapshot: MonitorSnapshot): void | Promise<void>;
  onState(state: ConnectionState): void;
};

export function createSocketClient({ url, onMessage, onState }: SocketOptions) {
  let socket: WebSocket | null = null;
  let retryDelay = 1000;
  let closed = false;
  let keepAlive: number | undefined;
  let retryTimer: number | undefined;

  const connect = () => {
    if (closed) {
      return;
    }

    onState("connecting");
    socket = new WebSocket(url);

    socket.addEventListener("open", () => {
      if (closed) return;
      retryDelay = 1000;
      onState("open");
      keepAlive = window.setInterval(() => {
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send("ping");
        }
      }, 15000);
    });

    socket.addEventListener("message", async (event) => {
      if (closed) return;
      try {
        const snapshot = JSON.parse(event.data);
        if (
          !snapshot ||
          typeof snapshot !== "object" ||
          Array.isArray(snapshot)
        ) {
          throw new Error("Expected a telemetry snapshot");
        }
        await onMessage(snapshot);
      } catch (error) {
        console.error("Invalid WebSocket payload", error);
      }
    });

    socket.addEventListener("error", () => {
      socket?.close();
    });

    socket.addEventListener("close", () => {
      window.clearInterval(keepAlive);
      keepAlive = undefined;
      if (closed) {
        return;
      }
      onState("reconnecting");
      retryTimer = window.setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 1.7, 10000);
    });
  };

  return {
    start() {
      if (socket || closed) return;
      connect();
    },
    stop() {
      closed = true;
      window.clearInterval(keepAlive);
      window.clearTimeout(retryTimer);
      socket?.close();
    },
  };
}
