import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { requestJson, stateQueryKey } from "./api";
import { createSocketClient } from "./socket";
import type { ConnectionState, MonitorSnapshot } from "./types";

export function useMonitorState() {
  const queryClient = useQueryClient();
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const query = useQuery({
    queryKey: stateQueryKey,
    queryFn: ({ signal }) =>
      requestJson<MonitorSnapshot>("/api/state", { signal }),
    staleTime: Infinity,
    structuralSharing: false,
    retry: 1,
    refetchInterval: connection === "open" ? false : 5000,
  });

  useEffect(() => {
    let active = true;
    const socket = createSocketClient({
      url: `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/ws`,
      onState: setConnection,
      async onMessage(snapshot) {
        // A slower HTTP response must not overwrite a newer live frame.
        await queryClient.cancelQueries({ queryKey: stateQueryKey });
        if (active) queryClient.setQueryData(stateQueryKey, snapshot);
      },
    });
    socket.start();
    return () => {
      active = false;
      socket.stop();
    };
  }, [queryClient]);

  return { ...query, connection };
}
