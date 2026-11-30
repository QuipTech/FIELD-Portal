"use client";

import { useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { ErrorToast } from "@/components/ui/errorToast";
import { LoadingSpinner } from "@/components/ui/loadingSpinner";
import { CaseHeaderBar } from "@/components/supportCases/caseHeaderBar";
import { CaseThread } from "@/components/supportCases/caseThread/caseThread";
import { CaseThreadSkeleton } from "@/components/supportCases/caseThread/caseThreadSkeleton";
import { CaseComposer } from "@/components/supportCases/caseComposer";
import { useSignedInProfile } from "@/lib/auth/useSignedInProfile";
import { toApiErrorMessage } from "@/lib/api/apiErrorMessage";
import type { SupportCaseChanges } from "@/lib/types/supportCase";
import { useAdminCase } from "./useAdminCase";
import { canMarkWaiting, canResolve, staffReplyClosedReason } from "./staffCaseRules";
import { AdminCaseSidePanel } from "./adminCaseSidePanel";

// A13b: one case for staff — the shared thread (with internal notes) and
// the case's controls.
interface AdminCaseViewProps {
  caseNumber: number;
  // The list the breadcrumb returns to: the admin queue, or the client
  // portal's Support cases for assigned staff.
  backHref?: string;
}

export const AdminCaseView = ({ caseNumber, backHref = "/admin/cases" }: AdminCaseViewProps) => {
  const { supportCase, thread, updateCase, updateNote, deleteNote } = useAdminCase(caseNumber);
  const profile = useSignedInProfile();
  const [toast, setToast] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const item = supportCase.data;
  // Notes live in the side panel, not the chat.
  const chatMessages = thread.messages.filter((message) => !message.isInternal);
  const internalNotes = thread.messages.filter((message) => message.isInternal);

  const change = async (changes: SupportCaseChanges) => {
    setIsSaving(true);
    await updateCase(changes)
      .catch((error: unknown) => setToast(toApiErrorMessage(error, "Couldn't save that change.")))
      .finally(() => setIsSaving(false));
  };

  const headerActions = item && (
    <>
      {canMarkWaiting(item) && (
        <Button disabled={isSaving} onClick={() => change({ status: "waiting_on_customer" })}>
          Mark waiting on customer
        </Button>
      )}
      {canResolve(item) && (
        <Button variant="primary" disabled={isSaving} onClick={() => change({ status: "resolved" })}>
          <Icon name="check" />
          Resolve
        </Button>
      )}
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <CaseHeaderBar
        backHref={backHref}
        backLabel="Support cases"
        caseNumber={caseNumber}
        item={item}
        audience="staff"
        isLive={thread.isLive}
        actions={headerActions}
      />
      {!item ? (
        <div className="flex flex-1 items-center justify-center text-mutedGray">
          {supportCase.isLoading ? (
            <LoadingSpinner size="md" />
          ) : (
            <p className="text-sm">
              {supportCase.error ?? "This case doesn't exist."}{" "}
              <Link href={backHref} className="text-primary hover:underline">
                Back to support cases
              </Link>
            </p>
          )}
        </div>
      ) : (
        <div className="max-md:flex-col max-md:overflow-y-auto flex min-h-0 flex-1">
          <main className="max-md:min-h-[75%] max-md:flex-none flex min-w-0 flex-1 flex-col bg-surfaceGray">
            <div className="flex-1 overflow-y-auto px-6 py-6">
              {thread.isLoading ? (
                <CaseThreadSkeleton />
              ) : (
                <CaseThread
                  messages={chatMessages}
                  events={thread.events}
                  perspective="staff"
                  currentUserId={profile?.user.id ?? null}
                  companyName={item.company.name}
                />
              )}
              {thread.error && <p className="mt-3 text-sm text-danger">{thread.error}</p>}
            </div>
            <CaseComposer
              scope="staff"
              caseNumber={caseNumber}
              typingName={thread.typingName}
              closedReason={staffReplyClosedReason(item)}
              hint="Customer sees replies in the portal and gets an email"
              onSend={thread.sendMessage}
              onTyping={thread.noteTyping}
              onError={setToast}
            />
          </main>
          <AdminCaseSidePanel
            item={item}
            currentUserId={profile?.user.id ?? null}
            isSaving={isSaving}
            onChange={change}
            internalNotes={internalNotes}
            onUpdateNote={updateNote}
            onDeleteNote={deleteNote}
            noteComposer={
              item.status !== "closed" && (
                <CaseComposer
                  scope="staff"
                  caseNumber={caseNumber}
                  typingName={null}
                  closedReason={null}
                  isInternal
                  allowAttachments={false}
                  className="rounded-xl bg-surface p-3"
                  onSend={thread.sendMessage}
                  onTyping={thread.noteTyping}
                  onError={setToast}
                />
              )
            }
          />
        </div>
      )}
      {toast && <ErrorToast key={toast} message={toast} onDismiss={() => setToast(null)} />}
    </div>
  );
};
