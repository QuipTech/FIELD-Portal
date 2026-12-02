import type { Socket } from "socket.io-client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { refreshAccessToken } from "../auth/refreshAccessToken";
import { reconnectWithFreshToken } from "./reconnectWithFreshToken";

vi.mock("../auth/refreshAccessToken", () => ({ refreshAccessToken: vi.fn() }));

const createSocket = () => {
  const handlers: Record<string, (error?: Error) => void> = {};
  const connect = vi.fn();
  const isStillWanted = { current: true };
  const socket = {
    on: (event: string, handler: (error?: Error) => void) => {
      handlers[event] = handler;
    },
    connect,
  } as unknown as Socket;
  reconnectWithFreshToken(socket, () => isStillWanted.current);
  const emit = async (event: string, message?: string) => {
    handlers[event](message ? new Error(message) : undefined);
    await Promise.resolve();
  };
  return { isStillWanted, connect, emit };
};

describe("reconnectWithFreshToken", () => {
  beforeEach(() => {
    vi.mocked(refreshAccessToken).mockReset().mockResolvedValue("fresh");
  });

  it("refreshes and reconnects once until a connection succeeds", async () => {
    const { connect, emit } = createSocket();
    await emit("connect_error", "unauthorized");
    await emit("connect_error", "unauthorized");
    expect(connect).toHaveBeenCalledTimes(1);
    await emit("connect");
    await emit("connect_error", "unauthorized");
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it("leaves other errors to Socket.IO's own retry", async () => {
    const { connect, emit } = createSocket();
    await emit("connect_error", "timeout");
    expect(refreshAccessToken).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it("stays closed when the session is over or the page closed the socket", async () => {
    vi.mocked(refreshAccessToken).mockResolvedValueOnce(null);
    const ended = createSocket();
    await ended.emit("connect_error", "unauthorized");
    expect(ended.connect).not.toHaveBeenCalled();

    const closed = createSocket();
    const pending = closed.emit("connect_error", "unauthorized");
    closed.isStillWanted.current = false;
    await pending;
    expect(closed.connect).not.toHaveBeenCalled();
  });
});
