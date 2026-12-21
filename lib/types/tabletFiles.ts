import type { DesignStatus } from "@/lib/api/machineDesignApi";

// "Send to tablet" (backend migration 0144). The limits are the backend's.
export const MAX_TABLET_FILES = 32;
export const MAX_TABLET_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_TABLET_SEND_BYTES = 100 * 1024 * 1024;

export interface FileTransferSummary {
  status: DesignStatus;
  error: string | null;
  // Cancelled in the Portal (its status is then failed); missing from older backends.
  cancelled?: boolean;
  files: { name: string; sizeBytes: number }[];
}

export interface TabletFileSend extends FileTransferSummary {
  id: string;
  sendId: string;
  senderName: string | null;
  createdAt: string;
  updatedAt: string;
}

export const isPendingSend = (send: Pick<FileTransferSummary, "status">) => send.status === "waiting" || send.status === "downloading";

// A download this long without finishing is worth a warning: later sends wait
// behind it.
const SLOW_DOWNLOAD_MS = 5 * 60 * 1000;

// What a pending send is waiting for. The tablet takes one at a time, oldest first.
export const pendingSendMessage = (send: TabletFileSend, sends: TabletFileSend[], now = Date.now()): string => {
  if (send.status === "downloading") {
    return now - new Date(send.updatedAt).getTime() > SLOW_DOWNLOAD_MS
      ? "The tablet hasn't finished this download, and later files wait behind it. Restart the FIELD app on the tablet, or cancel this send."
      : "The tablet is downloading…";
  }
  return sends.some((other) => other.id !== send.id && isPendingSend(other) && other.createdAt < send.createdAt)
    ? "Uploaded. Waiting for an earlier send to finish…"
    : "Uploaded. Waiting for the tablet to start…";
};

// Why these files can't be sent together, or null.
export const tabletFilesProblem = (files: { name: string; size: number }[]): string | null => {
  if (files.length > MAX_TABLET_FILES) return `Send up to ${MAX_TABLET_FILES} files at a time.`;
  const large = files.find((file) => file.size > MAX_TABLET_FILE_BYTES);
  if (large) return `${large.name} is over 50 MB.`;
  const empty = files.find((file) => file.size === 0);
  if (empty) return `${empty.name} is empty or is a folder.`;
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_TABLET_SEND_BYTES) return "One send can be up to 100 MB in total.";
  return null;
};

// The files go up one after another in one request: how many bytes of each
// have gone when this fraction (0–1) of the whole has.
export const uploadedPerFile = (files: { size: number }[], fraction: number): number[] => {
  let left = Math.floor(files.reduce((sum, file) => sum + file.size, 0) * fraction);
  return files.map((file) => {
    const sent = Math.min(file.size, left);
    left -= sent;
    return sent;
  });
};

// Adds files to the ones already chosen; the same name (Windows ignores case)
// replaces the earlier file.
export const addTabletFiles = <T extends { name: string }>(chosen: T[], added: T[]): T[] => {
  const byName = new Map(chosen.map((file) => [file.name.toLowerCase(), file]));
  added.forEach((file) => byName.set(file.name.toLowerCase(), file));
  return Array.from(byName.values());
};
