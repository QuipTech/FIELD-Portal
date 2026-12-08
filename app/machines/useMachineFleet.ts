"use client";

import { useEffect, useState } from "react";
import { useApiResource } from "@/lib/hooks/useApiResource";
import { EMPTY_MACHINE_FILTERS, listMachinesRequest } from "@/lib/api/machineFleetApi";
import type { MachineFleetFilters } from "@/lib/types/machineFleet";
import { useFleetPaging } from "./useFleetPaging";

const SEARCH_DEBOUNCE_MS = 300;

// The Machines list for the filter panel's choices and the top bar search.
// Bumping `reloadToken` (e.g. after adding a machine) loads it again.
export const useMachineFleet = (search: string, reloadToken: number) => {
  const [filters, setFilters] = useState<MachineFleetFilters>(EMPTY_MACHINE_FILTERS);
  const [debouncedSearch, setDebouncedSearch] = useState(search);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const { page, setPage, pageSize, changePageSize } = useFleetPaging(JSON.stringify([filters, debouncedSearch]));

  const fleet = useApiResource(
    (accessToken) => listMachinesRequest(accessToken, filters, debouncedSearch, page, pageSize),
    [filters.site, filters.make, filters.status, filters.machineClass, filters.group, filters.source, debouncedSearch, reloadToken, page, pageSize],
    "Couldn't load machines. Please try again.",
  );

  useEffect(() => {
    if (fleet.isLoading) return;
    const timer = setTimeout(fleet.reload, 5000);
    return () => clearTimeout(timer);
  }, [fleet.isLoading, fleet.reload]);

  // Machines can leave the list (transferred, removed) while their page is
  // open, or the URL can name a page past the end: show the last page instead.
  useEffect(() => {
    const data = fleet.data;
    if (fleet.isLoading || !data || data.page !== page) return;
    const lastPage = Math.max(1, Math.ceil(data.total / data.pageSize));
    if (page > lastPage) setPage(lastPage);
  }, [fleet.data, fleet.isLoading, page, setPage]);

  // Values come from the filter panel's own options, so they're valid.
  const updateFilter = (key: keyof MachineFleetFilters, value: string) =>
    setFilters((current) => ({ ...current, [key]: value }) as MachineFleetFilters);

  const clearFilters = () => setFilters(EMPTY_MACHINE_FILTERS);

  return { filters, updateFilter, clearFilters, fleet, debouncedSearch, page, setPage, pageSize, changePageSize };
};
