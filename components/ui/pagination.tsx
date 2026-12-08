import { Button } from "./button";
import { SelectInput } from "./selectInput";
import { Icon } from "../icons/icon";

interface PaginationProps {
  page: number;
  pageSize: number;
  // Rows matching the list's filters, across every page.
  total: number;
  onPageChange: (page: number) => void;
  // Pass both to offer a "Per page" choice.
  pageSizeOptions?: number[];
  onPageSizeChange?: (pageSize: number) => void;
}

// "26–50 of 80  ‹ Previous  Page 2 of 4  Next ›" under a paged list.
// Renders nothing while everything fits on one page, unless the list offers a
// page size: then it stays for as long as there are rows.
export const Pagination = ({ page, pageSize, total, onPageChange, pageSizeOptions, onPageSizeChange }: PaginationProps) => {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const hasPageSizes = Boolean(pageSizeOptions && onPageSizeChange);
  if (hasPageSizes ? total === 0 : pageCount <= 1) return null;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);

  return (
    <nav aria-label="Pagination" className="flex flex-none flex-wrap items-center gap-2 text-xs text-mutedGray">
      <span>
        {first}–{last} of {total.toLocaleString("en-GB")}
      </span>
      {hasPageSizes && (
        <label className="ml-3 flex items-center gap-1.5">
          Per page
          <SelectInput
            className="!h-8 !text-xs"
            value={pageSize}
            onChange={(event) => onPageSizeChange?.(Number(event.target.value))}
          >
            {pageSizeOptions?.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </SelectInput>
        </label>
      )}
      <Button size="sm" className="ml-auto" onClick={() => onPageChange(page - 1)} disabled={page <= 1}>
        <Icon name="chevl" className="h-3.5 w-3.5" />
        Previous
      </Button>
      <span>
        Page {page} of {pageCount}
      </span>
      <Button size="sm" onClick={() => onPageChange(page + 1)} disabled={page >= pageCount}>
        Next
        <Icon name="chevr" className="h-3.5 w-3.5" />
      </Button>
    </nav>
  );
};
