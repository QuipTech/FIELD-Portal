"use client";

import { useState } from "react";
import { Icon } from "@/components/icons/icon";
import { DocumentViewer, type ViewableDocument } from "@/components/machines/documentViewer/documentViewer";
import { LoadErrorState } from "@/components/ui/loadErrorState";
import { LoadingSpinner } from "@/components/ui/loadingSpinner";
import { Tag } from "@/components/ui/tag";
import { formatFileSize } from "@/lib/format/fileSize";
import { formatShortDateTime } from "@/lib/format/shortDate";
import type { MachineDocument } from "@/lib/types/machineDocument";

interface ReceivedFromTabletProps {
  files: MachineDocument[];
  isLoading: boolean;
  error: string | null;
  freshIds: ReadonlySet<string>;
  onRefresh: () => void;
}

// What the tablet sent with Send to Portal, newest first. A file that arrives
// while this is open is highlighted.
export const ReceivedFromTablet = ({ files, isLoading, error, freshIds, onRefresh }: ReceivedFromTabletProps) => {
  const [viewing, setViewing] = useState<ViewableDocument | null>(null);

  if (isLoading && files.length === 0) {
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-sm text-mutedGray">
        <LoadingSpinner size="sm" />
        Looking for files from the tablet…
      </div>
    );
  }
  if (error && files.length === 0) return <LoadErrorState message={error} onRetry={onRefresh} className="!p-4" />;

  return (
    <div className="flex flex-col gap-3">
      {files.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-borderGrayStrong px-4 py-6 text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-fillGray text-mutedGray">
            <Icon name="download" className="h-5 w-5" />
          </span>
          <span className="text-sm font-medium text-ink">Nothing from the tablet yet</span>
          <span className="text-xs text-bodyGray">
            On the tablet, open Send to Portal and choose a file (PDF, DOC, DOCX, JPG, PNG, HEIC, DXF, LOC, XML or CFG, up to 20 MB). It shows up here by itself.
          </span>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {files.map((file) => {
            const isFresh = freshIds.has(file.id);
            return (
              <li
                key={file.id}
                className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 transition-colors ${
                  isFresh ? "border-primaryBorder bg-primaryTint" : "border-borderGray bg-surface"
                }`}
              >
                <span className="flex h-9 w-9 flex-none items-center justify-center rounded-md bg-fillGray text-bodyGray">
                  <Icon name={file.contentType.startsWith("image/") ? "image" : "file"} className="h-4 w-4" />
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setViewing({ fileName: file.fileName, contentType: file.contentType, url: file.signedUrl, downloadUrl: file.downloadUrl })
                  }
                  className="flex min-w-0 flex-1 flex-col items-start text-left"
                  title={`Open ${file.fileName}`}
                >
                  <span className="flex w-full items-center gap-2">
                    <span className="truncate text-sm font-medium text-ink hover:underline">{file.fileName}</span>
                    {isFresh && <Tag tone="primary">New</Tag>}
                  </span>
                  <span className="text-xs tabular-nums text-mutedGray">
                    {formatFileSize(file.sizeBytes)} · {formatShortDateTime(file.uploadedAt)}
                  </span>
                </button>
                <a
                  href={file.downloadUrl}
                  aria-label={`Download ${file.fileName}`}
                  title="Download"
                  className="flex-none rounded-md p-2 text-bodyGray hover:bg-fillGray"
                >
                  <Icon name="download" className="h-4 w-4" />
                </a>
              </li>
            );
          })}
        </ul>
      )}
      {error && files.length > 0 && (
        <span role="status" className="text-xs text-mutedGray">
          {error}
        </span>
      )}
      <button
        type="button"
        onClick={onRefresh}
        className="flex items-center gap-1.5 self-start rounded-md px-2 py-1 text-xs text-bodyGray hover:bg-fillGray"
      >
        <Icon name="history" className="h-3.5 w-3.5" />
        Refresh now
      </button>
      {viewing && <DocumentViewer document={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
};
