"use client";

import { useSyncExternalStore } from "react";
import { getAccessToken } from "./authSession";

// Read once per render; the token has no change event to subscribe to.
const subscribe = () => () => {};

// undefined on the server and while hydrating (localStorage isn't readable
// there), so both render the same thing. Then the token, or null when signed out.
export const useAccessToken = (): string | null | undefined =>
  useSyncExternalStore(subscribe, getAccessToken, () => undefined);
