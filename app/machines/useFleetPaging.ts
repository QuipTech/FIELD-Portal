"use client";

import { useEffect, useState } from "react";
import { MACHINES_PAGE_SIZE, MACHINES_PAGE_SIZE_OPTIONS } from "@/lib/api/machineFleetApi";

// Read from location rather than useSearchParams to keep the page static.
const readParam = (name: string) =>
  typeof window === "undefined" ? 0 : Number(new URLSearchParams(window.location.search).get(name));

const readPage = () => {
  const page = readParam("page");
  return Number.isInteger(page) && page > 1 ? page : 1;
};

const readPageSize = () => {
  const size = readParam("perPage");
  return MACHINES_PAGE_SIZE_OPTIONS.includes(size) ? size : MACHINES_PAGE_SIZE;
};

const writeParams = (page: number, pageSize: number) => {
  const url = new URL(window.location.href);
  if (page > 1) url.searchParams.set("page", String(page));
  else url.searchParams.delete("page");
  if (pageSize !== MACHINES_PAGE_SIZE) url.searchParams.set("perPage", String(pageSize));
  else url.searchParams.delete("perPage");
  window.history.replaceState(null, "", url);
};

// The Machines list's page and page size, kept in the URL so coming back from
// a machine reopens the same page. A change of `resetKey` (the filters and
// search) or of the page size goes back to page 1.
export const useFleetPaging = (resetKey: string) => {
  const [pageSize, setPageSize] = useState(readPageSize);
  const [current, setCurrent] = useState(() => ({ resetKey, page: readPage() }));
  const page = current.resetKey === resetKey ? current.page : 1;
  // Set during render, so the old page is never requested with new filters.
  if (current.resetKey !== resetKey) setCurrent({ resetKey, page: 1 });

  const setPage = (next: number) => setCurrent({ resetKey, page: next });
  const changePageSize = (size: number) => {
    setPageSize(size);
    setPage(1);
  };

  useEffect(() => writeParams(page, pageSize), [page, pageSize]);

  return { page, setPage, pageSize, changePageSize };
};
