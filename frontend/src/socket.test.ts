import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createSocketClient } from "./socket";

class TestSocket extends EventTarget {
  static OPEN = 1;
  static instances: Array<TestSocket> = [];
  readyState = 0;
  send = vi.fn();
  close = vi.fn(() => this.dispatchEvent(new Event("close")));
  constructor() {
    super();
    TestSocket.instances.push(this);
  }
  open() {
    this.readyState = TestSocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  TestSocket.instances = [];
  vi.stubGlobal("WebSocket", TestSocket);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("stop clears ping and retry timers and ignores late messages", () => {
  const onMessage = vi.fn();
  const client = createSocketClient({
    url: "ws://localhost/ws",
    onMessage,
    onState: vi.fn(),
  });
  client.start();
  const socket = TestSocket.instances[0];
  socket.open();
  vi.advanceTimersByTime(15000);
  expect(socket.send).toHaveBeenCalledWith("ping");
  socket.close();

  client.stop();
  socket.dispatchEvent(new MessageEvent("message", { data: "{}" }));
  vi.advanceTimersByTime(60000);

  expect(TestSocket.instances).toHaveLength(1);
  expect(onMessage).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test("reconnects after closure without duplicating start", () => {
  const client = createSocketClient({
    url: "ws://localhost/ws",
    onMessage: vi.fn(),
    onState: vi.fn(),
  });
  client.start();
  client.start();
  TestSocket.instances[0].close();

  vi.advanceTimersByTime(1000);

  expect(TestSocket.instances).toHaveLength(2);
  client.stop();
  expect(vi.getTimerCount()).toBe(0);
});
