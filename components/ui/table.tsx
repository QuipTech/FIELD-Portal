"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

interface FlexChildProps {
  children: ReactNode;
  flex?: number;
  className?: string;
}

// On a phone each row is a card (see globals.css). The column names come from
// the header row, so no table has to repeat them on its cells.
const useCellLabels = () => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const table = ref.current;
    if (!table) return;
    const label = () => {
      const headers = Array.from(table.querySelector("[data-table-header]")?.children ?? [], (cell) =>
        (cell.textContent ?? "").trim(),
      );
      table.querySelectorAll("[data-table-row]").forEach((row) => {
        Array.from(row.children).forEach((cell, index) => cell.setAttribute("data-label", headers[index] ?? ""));
      });
    };
    label();
    const observer = new MutationObserver(label);
    observer.observe(table, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  return ref;
};

export const Table = ({ children, className = "" }: { children: ReactNode; className?: string }) => {
  const ref = useCellLabels();
  return (
    <div
      ref={ref}
      data-table
      className={`flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-borderGray bg-surface max-md:flex-none ${className}`}
    >
      {children}
    </div>
  );
};

export const TableHeaderRow = ({ children }: { children: ReactNode }) => (
  <div data-table-header className="flex gap-3 border-b border-borderGray bg-fillGray px-4 py-2.5 max-md:hidden">{children}</div>
);

export const TableHeaderCell = ({ children, flex = 1 }: FlexChildProps) => (
  <div style={{ flex } as CSSProperties} className="text-xs font-medium uppercase tracking-wide text-bodyGray">
    {children}
  </div>
);

interface TableRowProps {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
}

export const TableRow = ({ children, className = "", onClick }: TableRowProps) => (
  <div
    data-table-row
    onClick={onClick}
    className={`flex items-center gap-3 border-b border-borderGray px-4 py-3.5 last:border-b-0 ${className}`}
  >
    {children}
  </div>
);

export const TableCell = ({ children, flex = 1, className = "" }: FlexChildProps) => (
  <div style={{ flex } as CSSProperties} className={`min-w-0 truncate text-[15px] text-ink ${className}`}>
    {children}
  </div>
);
