import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFleetPaging } from "./useFleetPaging";

vi.mock("@/lib/api/machineFleetApi", () => ({ MACHINES_PAGE_SIZE: 25, MACHINES_PAGE_SIZE_OPTIONS: [25, 50, 100] }));

const renderPaging = () => renderHook(({ resetKey }) => useFleetPaging(resetKey), { initialProps: { resetKey: "all" } });

describe("useFleetPaging", () => {
  afterEach(() => window.history.replaceState(null, "", "/machines"));

  it("opens on the page and page size in the URL", () => {
    window.history.replaceState(null, "", "/machines?page=3&perPage=50");
    const { result } = renderPaging();
    expect(result.current.page).toBe(3);
    expect(result.current.pageSize).toBe(50);
  });

  it("ignores values it doesn't offer", () => {
    window.history.replaceState(null, "", "/machines?page=-2&perPage=7");
    const { result } = renderPaging();
    expect(result.current.page).toBe(1);
    expect(result.current.pageSize).toBe(25);
  });

  it("returns to page 1 when the filters change, also after changing back", () => {
    const { result, rerender } = renderPaging();
    act(() => result.current.setPage(2));
    expect(window.location.search).toBe("?page=2");
    rerender({ resetKey: "down" });
    expect(result.current.page).toBe(1);
    rerender({ resetKey: "all" });
    expect(result.current.page).toBe(1);
    expect(window.location.search).toBe("");
  });

  it("returns to page 1 when the page size changes", () => {
    const { result } = renderPaging();
    act(() => result.current.setPage(2));
    act(() => result.current.changePageSize(100));
    expect(result.current.page).toBe(1);
    expect(window.location.search).toBe("?perPage=100");
  });
});
