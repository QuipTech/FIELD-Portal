// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SendToTablet } from "./sendToTablet";

const list = vi.fn();
const send = vi.fn();
const cancelSend = vi.fn();
const removeSend = vi.fn();
vi.mock("@/lib/api/tabletFilesApi", () => ({
  listTabletFileSendsRequest: (...args: unknown[]) => list(...args),
  cancelTabletFileSendRequest: (...args: unknown[]) => cancelSend(...args),
  removeTabletFileSendRequest: (...args: unknown[]) => removeSend(...args),
  sendTabletFilesRequest: (...args: unknown[]) => send(...args),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SendToTablet", () => {
  it("sends dropped files, retries with the same send ID and shows the status", async () => {
    list.mockResolvedValueOnce({ sends: [] }).mockResolvedValue({
      sends: [{ id: "d1", sendId: "s1", status: "waiting", error: null, senderName: "Ada", createdAt: "2026-11-27T01:00:00Z", updatedAt: "2026-11-27T01:00:00Z", files: [{ name: "pit.dxf", sizeBytes: 4 }] }],
    });
    send.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({});
    render(<SendToTablet machineId="m1" />);

    const file = new File(["data"], "pit.dxf");
    fireEvent.drop(screen.getByText("Drop files here"), { dataTransfer: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Send to tablet" }));
    await screen.findByText("Couldn't send the files. Check your connection and try again.");
    fireEvent.click(screen.getByRole("button", { name: "Resend" }));

    await screen.findByText("Waiting");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Send to tablet" })).toBeNull());
    expect(send.mock.calls[0]).toEqual(["m1", expect.any(String), [file], expect.any(Function), expect.any(AbortSignal)]);
    expect(send.mock.calls[1][1]).toBe(send.mock.calls[0][1]);
  });

  it("shows how much has uploaded", async () => {
    list.mockResolvedValue({ sends: [] });
    let report: (fraction: number) => void = () => undefined;
    send.mockImplementation((...args: unknown[]) => {
      report = args[3] as (fraction: number) => void;
      return new Promise(() => undefined);
    });
    render(<SendToTablet machineId="m1" />);
    fireEvent.drop(screen.getByText("Drop files here"), { dataTransfer: { files: [new File(["data"], "pit.dxf")] } });
    fireEvent.click(screen.getByRole("button", { name: "Send to tablet" }));

    act(() => report(0.5));
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
    expect(screen.getByRole("button", { name: /Uploading 50%/ })).toBeTruthy();

    act(() => report(1));
    expect(screen.getByText("Upload complete. Saving on the server…")).toBeTruthy();
  });

  it("cancels an upload and resends the same files", async () => {
    list.mockResolvedValue({ sends: [] });
    send.mockImplementation(
      (...args: unknown[]) =>
        new Promise((_, reject) => (args[4] as AbortSignal).addEventListener("abort", () => reject(new Error("aborted")))),
    );
    render(<SendToTablet machineId="m1" />);
    const file = new File(["data"], "pit.dxf");
    fireEvent.drop(screen.getByText("Drop files here"), { dataTransfer: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Send to tablet" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await screen.findByText("Upload cancelled. Nothing was sent to the tablet.");
    fireEvent.click(screen.getByRole("button", { name: "Resend" }));
    expect(send.mock.calls[1][2]).toEqual([file]);
    expect(send.mock.calls[1][1]).toBe(send.mock.calls[0][1]);
  });

  it("cancels a pending send and removes a finished one", async () => {
    const item = (id: string, status: string, minute: number) => ({
      id, sendId: id, status, error: null, senderName: "Ada", createdAt: `2026-11-27T01:0${minute}:00Z`, updatedAt: `2026-11-27T01:0${minute}:00Z`,
      files: [{ name: `${id}.dxf`, sizeBytes: 4 }],
    });
    list.mockResolvedValue({ sends: [item("later", "waiting", 3), item("stuck", "downloading", 2), item("old", "arrived", 1)] });
    cancelSend.mockResolvedValue({});
    removeSend.mockResolvedValue(undefined);
    render(<SendToTablet machineId="m1" />);

    await screen.findByText("Uploaded. Waiting for an earlier send to finish…");
    expect(screen.getByText(/hasn't finished this download/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel sending stuck.dxf" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel send" }));
    await waitFor(() => expect(screen.queryByText("Cancel this send?")).toBeNull());
    expect(cancelSend).toHaveBeenCalledWith("m1", "stuck");
    expect(list).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("button", { name: "Remove from list: old.dxf" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(removeSend).toHaveBeenCalledWith("m1", "old"));
  });

  it("blocks a file over the limit", () => {
    list.mockResolvedValue({ sends: [] });
    render(<SendToTablet machineId="m1" />);
    const file = new File([new Uint8Array(50 * 1024 * 1024 + 1)], "big.bin");
    fireEvent.change(screen.getByLabelText("Files to send to the tablet"), { target: { files: [file] } });
    expect(screen.getByRole("alert").textContent).toBe("big.bin is over 50 MB.");
    expect((screen.getByRole("button", { name: "Send to tablet" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
