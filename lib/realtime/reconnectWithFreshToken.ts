import type { Socket } from "socket.io-client";
import { refreshAccessToken } from "../auth/refreshAccessToken";

// What the API's socket middleware answers a missing or expired token with.
const UNAUTHORIZED_MESSAGE = "unauthorized";

// Socket.IO never retries a connection the server refused, so an access token
// that expired (15 minutes) would leave the channel dead until a page reload.
// Refresh the session and connect again — once, until a connection succeeds,
// so a user the API really refuses isn't retried forever. `isStillWanted`
// stops a refresh that finishes late from reopening a closed channel.
export const reconnectWithFreshToken = (socket: Socket, isStillWanted: () => boolean): void => {
  let hasRetried = false;

  socket.on("connect", () => {
    hasRetried = false;
  });
  socket.on("connect_error", (error: Error) => {
    if (error.message !== UNAUTHORIZED_MESSAGE || hasRetried) return;
    hasRetried = true;
    void refreshAccessToken().then((token) => {
      if (token && isStillWanted()) socket.connect();
    });
  });
};
