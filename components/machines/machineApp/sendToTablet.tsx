"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirmDialog";
import { LoadingSpinner } from "@/components/ui/loadingSpinner";
import { UploadProgressBar } from "@/components/uploads/uploadProgressBar";
import { toApiErrorMessage } from "@/lib/api/apiErrorMessage";
import { cancelTabletFileSendRequest, listTabletFileSendsRequest, removeTabletFileSendRequest, sendTabletFilesRequest } from "@/lib/api/tabletFilesApi";
import { formatFileSize } from "@/lib/format/fileSize";
import { formatShortDateTime } from "@/lib/format/shortDate";
import { addTabletFiles, isPendingSend, pendingSendMessage, tabletFilesProblem, uploadedPerFile, type TabletFileSend } from "@/lib/types/tabletFiles";
import { FileTransferDetails } from "./fileTransferDetails";

const PENDING_POLL_MS = 3000;
const IDLE_POLL_MS = 15000;
const SHOWN_SENDS = 5;

interface SendToTabletProps {
  machineId: string;
  // Files dropped elsewhere in the window, to add to the chosen ones.
  incoming?: File[] | null;
}

// Choose or drop files, send them to this machine's tablet and follow each
// send. The caller shows it only to people who may send (mc.deliver).
export const SendToTablet = ({ machineId, incoming }: SendToTabletProps) => {
  const input = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<File[]>([]);
  const [isSending, setIsSending] = useState(false);
  // 0–1 of the upload to the server.
  const [progress, setProgress] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState("");
  // The viewer stopped the upload; the files stay chosen to resend.
  const [isCancelled, setIsCancelled] = useState(false);
  const upload = useRef<AbortController | null>(null);
  const [sends, setSends] = useState<TabletFileSend[]>([]);
  const [listError, setListError] = useState("");
  // The send being cancelled (pending) or removed (finished), while asking.
  const [ending, setEnding] = useState<TabletFileSend | null>(null);
  const [revision, setRevision] = useState(0);
  // Kept until the chosen files change, so a retry can't send them twice.
  const sendId = useRef<string | null>(null);

  const add = useCallback((files: File[]) => {
    if (!files.length) return;
    sendId.current = null;
    setError("");
    setIsCancelled(false);
    setChosen((previous) => addTabletFiles(previous, files));
  }, []);

  useEffect(() => {
    if (incoming) add(incoming);
  }, [incoming, add]);

  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let delay = IDLE_POLL_MS;
      try {
        const result = await listTabletFileSendsRequest(machineId);
        if (!current) return;
        setSends(result.sends);
        setListError("");
        if (result.sends.some(isPendingSend)) delay = PENDING_POLL_MS;
      } catch (loadError) {
        if (!current) return;
        setListError(toApiErrorMessage(loadError, "Couldn't refresh the send status."));
      }
      timer = setTimeout(poll, delay);
    };
    void poll();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [machineId, revision]);

  const problem = tabletFilesProblem(chosen);
  const totalBytes = chosen.reduce((sum, file) => sum + file.size, 0);
  const uploaded = uploadedPerFile(chosen, progress);

  const send = async () => {
    setError("");
    setIsCancelled(false);
    setProgress(0);
    setIsSending(true);
    sendId.current ??= crypto.randomUUID();
    const controller = new AbortController();
    upload.current = controller;
    try {
      await sendTabletFilesRequest(machineId, sendId.current, chosen, setProgress, controller.signal);
      sendId.current = null;
      setChosen([]);
      setRevision((value) => value + 1);
    } catch (sendError) {
      if (controller.signal.aborted) setIsCancelled(true);
      else setError(toApiErrorMessage(sendError, "Couldn't send the files. Check your connection and try again."));
    } finally {
      setIsSending(false);
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    if (!isSending) add(Array.from(event.dataTransfer.files));
  };

  return (
    <div className="flex w-full flex-col gap-3">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-5 text-center ${
          isDragging ? "border-primary bg-fillGray" : "border-borderGrayStrong"
        }`}
      >
        <Icon name="upload" className="h-5 w-5 text-mutedGray" />
        <span className="text-sm text-bodyGray">Drop files here</span>
        <Button size="sm" onClick={() => input.current?.click()} disabled={isSending}>
          Browse files
        </Button>
        <span className="text-xs text-mutedGray">Any file type · up to 32 files · 50 MB each · 100 MB per send</span>
        <input
          ref={input}
          type="file"
          multiple
          className="hidden"
          aria-label="Files to send to the tablet"
          onChange={(event) => {
            add(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
      </div>

      {chosen.length > 0 && (
        <div className="flex flex-col gap-2">
          <ul className="flex flex-col gap-1">
            {chosen.map((file, index) => (
              <li key={file.name} className="flex items-center gap-2 text-sm">
                <Icon name="file" className="h-3.5 w-3.5 flex-none text-mutedGray" />
                <span className="min-w-0 flex-1 truncate text-ink" title={file.name}>
                  {file.name}
                </span>
                <span className="text-xs tabular-nums text-mutedGray">
                  {!isSending
                    ? formatFileSize(file.size)
                    : uploaded[index] >= file.size
                      ? `${formatFileSize(file.size)} · Uploaded`
                      : `${formatFileSize(uploaded[index])} of ${formatFileSize(file.size)}`}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${file.name}`}
                  disabled={isSending}
                  onClick={() => {
                    sendId.current = null;
                    setError("");
                    setIsCancelled(false);
                    setChosen((previous) => previous.filter((other) => other !== file));
                  }}
                  className="rounded-md p-1 text-bodyGray hover:bg-fillGray disabled:opacity-50"
                >
                  <Icon name="x" className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
          {isSending && (
            <div className="flex flex-col gap-1">
              <UploadProgressBar fraction={progress} />
              <span role="status" className="text-xs tabular-nums text-bodyGray">
                {progress < 1
                  ? `${Math.floor(progress * 100)}% · ${formatFileSize(Math.floor(progress * totalBytes))} of ${formatFileSize(totalBytes)} uploaded · ${formatFileSize(Math.ceil((1 - progress) * totalBytes))} left`
                  : "Upload complete. Saving on the server…"}
              </span>
              <span className="text-xs text-mutedGray">Keep this window open until the upload finishes.</span>
            </div>
          )}
          {isCancelled && (
            <span role="status" className="text-xs text-bodyGray">
              Upload cancelled. Nothing was sent to the tablet.
            </span>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" onClick={() => void send()} disabled={isSending || Boolean(problem)}>
              {isSending ? <LoadingSpinner size="sm" /> : <Icon name="upload" className="h-3.5 w-3.5" />}
              {isSending ? (progress < 1 ? `Uploading ${Math.floor(progress * 100)}%` : "Saving…") : isCancelled || error ? "Resend" : "Send to tablet"}
            </Button>
            {/* Not once it has all gone up: the server is then creating the send. */}
            {isSending && progress < 1 && (
              <Button size="sm" onClick={() => upload.current?.abort()}>
                <Icon name="x" className="h-3.5 w-3.5" />
                Cancel
              </Button>
            )}
          </div>
        </div>
      )}
      {(problem || error) && (
        <span role="alert" className="text-xs text-danger">
          {problem || error}
        </span>
      )}

      {sends.length > 0 && (
        <ul className="flex flex-col divide-y divide-borderGray rounded-lg border border-borderGray" aria-live="polite">
          {sends.filter((item, index) => index < SHOWN_SENDS || isPendingSend(item)).map((item) => (
            <li key={item.id} className="px-3 py-2">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <FileTransferDetails
                    transfer={item}
                    caption={`${formatShortDateTime(item.createdAt)}${item.senderName ? ` · ${item.senderName}` : ""}`}
                  />
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`${isPendingSend(item) ? "Cancel sending" : "Remove from list:"} ${item.files.map((file) => file.name).join(", ")}`}
                  onClick={() => setEnding(item)}
                >
                  {isPendingSend(item) ? "Cancel" : "Remove"}
                </Button>
              </div>
              {isPendingSend(item) && (
                <span className="mt-1.5 flex items-center gap-2 text-xs text-bodyGray">
                  <LoadingSpinner size="sm" />
                  {pendingSendMessage(item, sends)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {ending && (
        <ConfirmDialog
          title={isPendingSend(ending) ? "Cancel this send?" : "Remove from this list?"}
          confirmLabel={isPendingSend(ending) ? "Cancel send" : "Remove"}
          onConfirm={async () => {
            await (isPendingSend(ending) ? cancelTabletFileSendRequest : removeTabletFileSendRequest)(machineId, ending.id);
            setRevision((value) => value + 1);
          }}
          onClose={() => setEnding(null)}
          toErrorMessage={(failure) => toApiErrorMessage(failure, "That didn't work. Check your connection and try again.")}
        >
          {isPendingSend(ending)
            ? "The tablet stops waiting for these files and moves on to the next send. You can send them again later."
            : "It stays in the machine's History. Files already on the tablet are not deleted."}
        </ConfirmDialog>
      )}
      {listError && <span role="status" className="text-xs text-mutedGray">{listError}</span>}
    </div>
  );
};
