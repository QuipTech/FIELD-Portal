"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toApiErrorMessage } from "@/lib/api/apiErrorMessage";
import { listMachineDocumentsRequest } from "@/lib/api/machineDocumentsApi";
import { requireAccessToken } from "@/lib/api/requireAccessToken";
import type { MachineDocument } from "@/lib/types/machineDocument";

export const RECEIVED_POLL_MS = 10_000;

// The files the machine's tablet has sent to the Portal (Send to Portal on
// the tablet makes them machine documents). There is no event for it yet, so
// it asks again every 10 s while `active` and the page is visible. A file that
// turns up after the first load is "fresh" until acknowledge() is called.
export const useTabletDocuments = (machineId: string, enabled: boolean, active: boolean) => {
  const [files, setFiles] = useState<MachineDocument[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [freshIds, setFreshIds] = useState<ReadonlySet<string>>(new Set());
  const known = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    try {
      const documents = await listMachineDocumentsRequest(requireAccessToken(), machineId);
      const fromTablet = documents
        .filter((document) => document.fromTablet)
        .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
      const before = known.current;
      known.current = new Set(fromTablet.map((document) => document.id));
      if (before) {
        const arrived = fromTablet.filter((document) => !before.has(document.id)).map((document) => document.id);
        if (arrived.length) setFreshIds((previous) => new Set([...Array.from(previous), ...arrived]));
      }
      setFiles(fromTablet);
      setError(null);
    } catch (loadError) {
      setError(toApiErrorMessage(loadError, "Couldn't load the files from the tablet."));
    }
  }, [machineId]);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (!document.hidden) await load();
      if (current) {
        setIsLoading(false);
        if (active) timer = setTimeout(tick, RECEIVED_POLL_MS);
      }
    };
    setIsLoading(known.current === null);
    void tick();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [enabled, active, load]);

  const acknowledge = useCallback(() => setFreshIds(new Set()), []);
  return { files, isLoading, error, freshIds, refresh: load, acknowledge };
};
