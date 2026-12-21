import type { TabletFileSend } from "../types/tabletFiles";
import { apiRequest } from "./httpClient";
import { uploadFormData } from "./multipartUpload";
import { requireAccessToken } from "./requireAccessToken";

const path = (machineId: string) => `/machines/${machineId}/tablet-files`;
const authorization = () => ({ Authorization: `Bearer ${requireAccessToken()}` });

export const listTabletFileSendsRequest = (machineId: string): Promise<{ sends: TabletFileSend[] }> =>
  apiRequest<{ sends: TabletFileSend[] }>(path(machineId), { headers: authorization(), cache: "no-store" });

// Ends a send the tablet hasn't finished.
export const cancelTabletFileSendRequest = (machineId: string, id: string): Promise<TabletFileSend> =>
  apiRequest<TabletFileSend>(`${path(machineId)}/${id}/cancel`, { method: "POST", headers: authorization() });

// Takes a finished send off the list; the machine's History keeps it.
export const removeTabletFileSendRequest = (machineId: string, id: string): Promise<void> =>
  apiRequest<void>(`${path(machineId)}/${id}`, { method: "DELETE", headers: authorization() });

// Retrying with the same sendId returns the first send instead of another.
export const sendTabletFilesRequest = (
  machineId: string,
  sendId: string,
  files: File[],
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<TabletFileSend> => {
  const body = new FormData();
  body.append("sendId", sendId);
  body.append("names", JSON.stringify(files.map((file) => file.name)));
  files.forEach((file) => body.append("files", file));
  return uploadFormData<TabletFileSend>(path(machineId), requireAccessToken(), body, onProgress, signal);
};
