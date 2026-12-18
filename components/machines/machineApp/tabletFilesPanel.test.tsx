// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MachineDocument } from "@/lib/types/machineDocument";
import { TabletFilesPanel } from "./tabletFilesPanel";

const documents = vi.fn();
vi.mock("@/lib/api/machineDocumentsApi", () => ({ listMachineDocumentsRequest: (...args: unknown[]) => documents(...args) }));
vi.mock("@/lib/api/requireAccessToken", () => ({ requireAccessToken: () => "token" }));
vi.mock("@/lib/api/tabletFilesApi", () => ({
  listTabletFileSendsRequest: () => Promise.resolve({ sends: [] }),
  sendTabletFilesRequest: vi.fn(),
}));

const doc = (id: string, fileName: string, fromTablet: boolean, uploadedAt = "2026-12-18T01:00:00Z"): MachineDocument => ({
  id,
  fileName,
  fromTablet,
  uploadedAt,
  historyEntryId: null,
  documentType: "other",
  contentType: "application/pdf",
  sizeBytes: 2048,
  signedUrl: "https://files/open",
  downloadUrl: `https://files/${id}`,
  uploadedByName: "Tablet",
  canDelete: false,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));

describe("TabletFilesPanel", () => {
  it("shows two tabs, and only the tablet's files under From the tablet", async () => {
    documents.mockResolvedValue([doc("1", "report.pdf", true), doc("2", "manual.pdf", false)]);
    render(<TabletFilesPanel machineId="m1" canSend canReceive />);
    await settle();

    expect(screen.getByRole("tab", { name: /Send to tablet/ }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: /From the tablet/ }));
    expect(screen.getByText("report.pdf")).toBeTruthy();
    expect(screen.queryByText("manual.pdf")).toBeNull();
    expect(screen.getByLabelText("Download report.pdf").getAttribute("href")).toBe("https://files/1");
  });

  it("explains an empty tab", async () => {
    documents.mockResolvedValue([]);
    render(<TabletFilesPanel machineId="m1" canSend canReceive />);
    await settle();
    fireEvent.click(screen.getByRole("tab", { name: /From the tablet/ }));
    expect(screen.getByText("Nothing from the tablet yet")).toBeTruthy();
  });

  it("badges a file that arrives while another tab is open, and highlights it", async () => {
    documents.mockResolvedValueOnce([doc("1", "old.pdf", true)]).mockResolvedValue([doc("2", "new.pdf", true, "2026-12-18T02:00:00Z"), doc("1", "old.pdf", true)]);
    render(<TabletFilesPanel machineId="m1" canSend canReceive />);
    await settle();
    expect(screen.queryByLabelText("1 new")).toBeNull();

    await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)));
    expect(screen.getByLabelText("1 new")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /From the tablet/ }));
    expect(screen.getByText("New")).toBeTruthy();
    // Newest first.
    const names = screen.getAllByTitle(/^Open /).map((button) => button.getAttribute("title"));
    expect(names).toEqual(["Open new.pdf", "Open old.pdf"]);

    await act(async () => void (await vi.advanceTimersByTimeAsync(6000)));
    expect(screen.queryByText("New")).toBeNull();
  });

  it("shows no tab bar when only one direction is allowed, and no requests without view access", async () => {
    documents.mockResolvedValue([]);
    const { unmount } = render(<TabletFilesPanel machineId="m1" canSend={false} canReceive />);
    await settle();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByText("Nothing from the tablet yet")).toBeTruthy();
    unmount();

    documents.mockClear();
    render(<TabletFilesPanel machineId="m1" canSend canReceive={false} />);
    await settle();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(documents).not.toHaveBeenCalled();
  });

  it("stops asking while closed", async () => {
    documents.mockResolvedValue([]);
    render(<TabletFilesPanel machineId="m1" canSend canReceive open={false} />);
    await settle();
    documents.mockClear();
    await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));
    expect(documents).not.toHaveBeenCalled();
  });

  it("keeps the chosen files when switching tabs", async () => {
    documents.mockResolvedValue([]);
    render(<TabletFilesPanel machineId="m1" canSend canReceive />);
    await settle();
    const input = screen.getByLabelText("Files to send to the tablet");
    fireEvent.change(input, { target: { files: [new File(["x"], "pit.dxf")] } });
    fireEvent.click(screen.getByRole("tab", { name: /From the tablet/ }));
    fireEvent.click(screen.getByRole("tab", { name: /Send to tablet/ }));
    expect(screen.getByText("pit.dxf")).toBeTruthy();
  });
});
