import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  JOB_FINISHED_EVENT,
  JOB_ITEM_EVENT,
  JOB_PROGRESS_EVENT,
  type AddResult,
  type ImageItem,
  type JobFinishedPayload,
  type JobItemPayload,
  type JobProgressPayload,
} from "../../ipc";
import { AppStateProvider, createInitialAppState } from "../../state";
import { JobFooter } from "../job/JobFooter";
import { useJobEvents } from "../job/useJobEvents";
import { ImagesToPdfAction } from "./ImagesToPdfAction";
import { ImagesToPdfSettings } from "./ImagesToPdfSettings";
import { ImagesToPdfStatus } from "./ImagesToPdfStatus";
import { ImagesToPdfView } from "./ImagesToPdfView";

const sampleImage1: ImageItem = {
  id: 1,
  name: "photo.jpg",
  width: 2480,
  height: 3508,
  format: "jpeg",
  pageCount: 1,
  bytes: 1258291, // 1.2 MB
  error: null,
};

const sampleImage2: ImageItem = {
  id: 2,
  name: "diagram.png",
  width: 1600,
  height: 900,
  format: "png",
  pageCount: 1,
  bytes: 245760, // 240 KB
  error: null,
};

const sampleImage3: ImageItem = {
  id: 3,
  name: "corrupt.png",
  width: 0,
  height: 0,
  format: null,
  pageCount: 0,
  bytes: 1024,
  error: { code: "DecodeFailed", detail: null },
};

interface IpcCall {
  cmd: string;
  args: unknown;
}

function mockAppIpc(
  answer: (cmd: string, args: unknown) => unknown,
): IpcCall[] {
  const calls: IpcCall[] = [];
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      return answer(cmd, args);
    },
    { shouldMockEvents: true },
  );
  return calls;
}

function Harness() {
  useJobEvents();
  return (
    <div>
      <aside>
        <ImagesToPdfSettings />
      </aside>
      <main>
        <ImagesToPdfView />
      </main>
      <footer>
        <JobFooter
          tab="imagesToPdf"
          idleStatus={<ImagesToPdfStatus />}
          action={<ImagesToPdfAction />}
        />
      </footer>
    </div>
  );
}

function renderHarness(initialLang = "ja-JP") {
  return render(
    <AppStateProvider initialState={createInitialAppState(initialLang)}>
      <Harness />
    </AppStateProvider>,
  );
}

describe("ImagesToPdf (T11)", () => {
  afterEach(() => {
    cleanup();
    clearMocks();
  });

  it("leaves a loading thumbnail blank and marks only one that failed", async () => {
    mockAppIpc((cmd, args) => {
      if (cmd === "add_images") {
        const result: AddResult<ImageItem> = {
          added: [sampleImage1, sampleImage3],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
        return result;
      }
      if (cmd === "get_thumbnail") {
        const isLoading =
          typeof args === "object" &&
          args !== null &&
          "id" in args &&
          args.id === sampleImage1.id;
        // photo.jpg never arrives; corrupt.png cannot be made.
        return isLoading
          ? new Promise(() => {})
          : Promise.reject({ code: "DecodeFailed", detail: null });
      }
      return undefined;
    });
    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));

    const failed = await screen.findByRole("img", {
      name: "corrupt.pngのサムネイル",
    });
    await waitFor(() => {
      expect(failed.querySelector("svg")).not.toBeNull();
    });
    const loading = screen.getByRole("img", { name: "photo.jpgのサムネイル" });
    expect(loading.querySelector("svg")).toBeNull();
  });

  describe("errors and results", () => {
    function mockRun(fail: Record<string, unknown> = {}) {
      return mockAppIpc((cmd) => {
        if (cmd in fail) {
          return Promise.reject(fail[cmd]);
        }
        if (cmd === "add_images") {
          const result: AddResult<ImageItem> = {
            added: [sampleImage1, sampleImage2, sampleImage3],
            skipped: { unsupported: 0, folders: 0, duplicates: 0 },
          };
          return result;
        }
        if (cmd === "pick_output_dir") {
          return { dirLabel: "out" };
        }
        if (cmd === "save_merged_pdf") {
          return new Promise(() => {});
        }
        return undefined;
      });
    }

    async function addImages() {
      fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
      await screen.findByText("photo.jpg");
    }

    it("shows a failed add on the empty list, and clears it once an add works", async () => {
      mockRun({ add_images: { code: "ReadFailed", detail: null } });
      renderHarness();

      fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
      expect(await screen.findByTestId("error-display")).toBeInTheDocument();
      expect(screen.getByTestId("drop-zone")).toBeInTheDocument();

      cleanup();
      clearMocks();
      mockRun();
      renderHarness();
      await addImages();
      expect(screen.queryByTestId("error-display")).not.toBeInTheDocument();
    });

    it("gives the reason for a failed conversion and for an unreadable image in the table", async () => {
      mockRun();
      renderHarness();
      await addImages();
      fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));
      fireEvent.click(screen.getByRole("button", { name: "変換を開始" }));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "キャンセル" })),
      );

      await act(async () => {
        await emit(JOB_ITEM_EVENT, {
          id: 1,
          status: "ok",
          outputs: ["photo.pdf"],
        });
        await emit(JOB_ITEM_EVENT, {
          id: 2,
          status: "failed",
          outputs: [],
          error: { code: "WriteFailed", detail: null },
        });
        await emit(JOB_FINISHED_EVENT, {
          succeeded: 1,
          failed: 1,
          noPages: 0,
          unprocessed: 0,
          cancelled: false,
        });
      });

      expect(screen.getByText("✕ 失敗")).toBeInTheDocument();
      expect(screen.getByText("ファイルの書き込みに失敗しました")).toHaveClass(
        "images-table-reason",
      );
      expect(screen.getByText("✕ 読み込めません")).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveClass("error-text");
    });

    it("does not mark merged pages as done when the merge was cancelled", async () => {
      mockRun();
      renderHarness();
      await addImages();
      fireEvent.click(screen.getByRole("button", { name: "PDFを保存" }));
      await screen.findByText("保存先を選んでいます…");

      await act(async () => {
        await emit(JOB_ITEM_EVENT, { id: 1, status: "ok", outputs: [] });
        await emit(JOB_ITEM_EVENT, { id: 2, status: "ok", outputs: [] });
        await emit(JOB_FINISHED_EVENT, {
          succeeded: 0,
          failed: 0,
          noPages: 0,
          unprocessed: 2,
          cancelled: true,
        });
      });

      expect(screen.queryByText("✓ 完了")).not.toBeInTheDocument();
      expect(screen.getAllByText("キャンセル")).toHaveLength(2);
    });

    it("drops the last result once the list changes", async () => {
      mockRun();
      renderHarness();
      await addImages();
      fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));
      fireEvent.click(screen.getByRole("button", { name: "変換を開始" }));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "キャンセル" })),
      );
      await act(async () => {
        await emit(JOB_ITEM_EVENT, { id: 1, status: "ok", outputs: ["a.pdf"] });
        await emit(JOB_FINISHED_EVENT, {
          succeeded: 1,
          failed: 0,
          noPages: 0,
          unprocessed: 1,
          cancelled: false,
        });
      });
      expect(screen.getByRole("status")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "1つのPDF" }));

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(screen.getByText("2ページのPDFになります")).toBeInTheDocument();
    });
  });

  it("shows DropZone in empty state, and adds images via dialog", async () => {
    const calls = mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        const result: AddResult<ImageItem> = {
          added: [sampleImage1, sampleImage2],
          skipped: {
            unsupported: 1,
            folders: 1,
            duplicates: 0,
          },
        };
        return result;
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    // DropZone is rendered
    expect(screen.getByTestId("drop-zone")).toBeInTheDocument();
    expect(screen.getByText("画像をドロップ")).toBeInTheDocument();

    // Click "画像を追加" in DropZone
    const addBtn = screen.getByRole("button", { name: "画像を追加" });
    fireEvent.click(addBtn);

    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "add_images",
        args: { source: "files" },
      });
    });

    // Items are now displayed
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
      expect(screen.getByText("diagram.png")).toBeInTheDocument();
    });

    // Skipped message is displayed in header
    expect(
      screen.getByText("（対象外：非対応 1件、フォルダ 1件）"),
    ).toBeInTheDocument();

    // Footer shows page count, and summary is no longer below the list
    expect(screen.getByText("2ページのPDFになります")).toBeInTheDocument();
    expect(
      screen.getByText("2ページのPDFになります").closest("footer"),
    ).not.toBeNull();
    expect(document.querySelector(".images-merge-summary")).toBeNull();
  });

  it("removes individual items and clears all items with remove_items IPC", async () => {
    const calls = mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        const result: AddResult<ImageItem> = {
          added: [sampleImage1, sampleImage2],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
        return result;
      }
      if (cmd === "remove_items") {
        return undefined;
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    // Add 2 images
    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    // Remove first item
    const removeButtons = screen.getAllByRole("button", {
      name: "一覧から外す",
    });
    fireEvent.click(removeButtons[0]);

    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "remove_items",
        args: { ids: [1] },
      });
    });

    await waitFor(() => {
      expect(screen.queryByText("photo.jpg")).not.toBeInTheDocument();
      expect(screen.getByText("diagram.png")).toBeInTheDocument();
    });

    // Clear all items
    const clearAllBtn = screen.getByRole("button", { name: "すべて外す" });
    fireEvent.click(clearAllBtn);

    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "remove_items",
        args: { ids: [2] },
      });
    });

    // Returns to DropZone
    await waitFor(() => {
      expect(screen.getByTestId("drop-zone")).toBeInTheDocument();
    });
  });

  it("reorders via Up/Down buttons, Alt + Up/Down, and pointer drag, sending ordered IDs to save_merged_pdf", async () => {
    const calls = mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        const result: AddResult<ImageItem> = {
          added: [sampleImage1, sampleImage2],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
        return result;
      }
      if (cmd === "save_merged_pdf") {
        return { savedName: "output.pdf" };
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    // Add images
    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    // 1. Reorder using Down button on first item
    const downButtons = screen.getAllByRole("button", { name: "下へ" });
    fireEvent.click(downButtons[0]);

    // photo.jpg is now second, diagram.png is first
    let rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("diagram.png");
    expect(rows[1]).toHaveTextContent("photo.jpg");

    // 2. Reorder using Alt + Up keyboard navigation
    rows[1].focus();
    fireEvent.keyDown(rows[1], { key: "ArrowUp", altKey: true });

    // photo.jpg is now first again
    rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("photo.jpg");
    expect(rows[1]).toHaveTextContent("diagram.png");

    // 3. Reorder using pointer drag & drop
    // pointerDown on first row, pointerUp on second row
    fireEvent.pointerDown(rows[0], { button: 0 });
    fireEvent.pointerMove(rows[1]);
    fireEvent.pointerUp(rows[1]);

    // diagram.png is now first, photo.jpg is second
    rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("diagram.png");
    expect(rows[1]).toHaveTextContent("photo.jpg");

    // Click "PDFを保存"
    const saveBtn = screen.getByRole("button", { name: "PDFを保存" });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "save_merged_pdf",
        args: {
          ids: [2, 1],
          pageSize: "fit",
          orientation: "auto",
          pdfA: false,
          password: null,
        },
      });
    });
  });

  it("excludes error rows from conversion targets", async () => {
    const calls = mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        const result: AddResult<ImageItem> = {
          added: [sampleImage1, sampleImage2, sampleImage3],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
        return result;
      }
      if (cmd === "save_merged_pdf") {
        return { savedName: "merged.pdf" };
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("corrupt.png")).toBeInTheDocument();
    });

    // Error reason is shown for corrupt.png
    expect(
      screen.getByText(
        "画像を読み込めませんでした。ファイルが壊れている可能性があります",
      ),
    ).toBeInTheDocument();

    // Footer shows 2 pages (excluding error row)
    expect(screen.getByText("2ページのPDFになります")).toBeInTheDocument();
    expect(
      screen.getByText("2ページのPDFになります").closest("footer"),
    ).not.toBeNull();
    expect(document.querySelector(".images-merge-summary")).toBeNull();

    // Click save
    fireEvent.click(screen.getByRole("button", { name: "PDFを保存" }));

    await waitFor(() => {
      // Targets only contain valid items 1 and 2, corrupt item 3 is excluded
      expect(calls).toContainEqual({
        cmd: "save_merged_pdf",
        args: {
          ids: [1, 2],
          pageSize: "fit",
          orientation: "auto",
          pdfA: false,
          password: null,
        },
      });
    });
  });

  it("opens folder dialog when starting without output directory in 'each' mode, updates settings panel, and starts conversion", async () => {
    const calls = mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        const result: AddResult<ImageItem> = {
          added: [sampleImage1],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
        return result;
      }
      if (cmd === "pick_output_dir") {
        return { dirLabel: "export-folder" };
      }
      if (cmd === "start_images_to_pdfs") {
        return undefined;
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    // Add an image
    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    // Switch output mode to "1枚ずつ別PDF"
    const eachModeBtn = screen.getByRole("button", { name: "1枚ずつ別PDF" });
    fireEvent.click(eachModeBtn);

    // Button label is now "変換を開始", and is ENABLED even without output dir
    const startBtn = screen.getByRole("button", { name: "変換を開始" });
    expect(startBtn).toBeEnabled();

    // Click start conversion without previously selecting folder
    fireEvent.click(startBtn);

    // pick_output_dir is called with kind: "imagesToPdf"
    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "pick_output_dir",
        args: { kind: "imagesToPdf" },
      });
    });

    // Settings panel output dir name is updated
    await waitFor(() => {
      expect(screen.getByText("export-folder")).toBeInTheDocument();
    });

    // start_images_to_pdfs is called with valid target ids and page size
    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "start_images_to_pdfs",
        args: {
          ids: [1],
          pageSize: "fit",
          orientation: "auto",
          pdfA: false,
          password: null,
        },
      });
    });
  });

  it("does not start conversion when pick_output_dir is cancelled in 'each' mode", async () => {
    const calls = mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "pick_output_dir") {
        return null;
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));
    const startBtn = screen.getByRole("button", { name: "変換を開始" });
    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "pick_output_dir",
        args: { kind: "imagesToPdf" },
      });
    });

    expect(calls.some((c) => c.cmd === "start_images_to_pdfs")).toBe(false);
  });

  it("shows error in bottom bar when pick_output_dir fails in 'each' mode", async () => {
    const calls = mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "pick_output_dir") {
        throw { code: "ReadFailed", detail: "read failed" };
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));
    const startBtn = screen.getByRole("button", { name: "変換を開始" });
    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "pick_output_dir",
        args: { kind: "imagesToPdf" },
      });
    });

    expect(calls.some((c) => c.cmd === "start_images_to_pdfs")).toBe(false);

    // Error is displayed in bottom bar
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "ファイルの読み込みに失敗しました",
      );
    });
  });

  it("disables conversion button while waiting for pick_output_dir dialog in 'each' mode", async () => {
    mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "pick_output_dir") {
        return new Promise(() => {}); // never resolves
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));
    const startBtn = screen.getByRole("button", { name: "変換を開始" });
    expect(startBtn).toBeEnabled();

    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(startBtn).toBeDisabled();
    });
  });

  it("starts conversion directly without pick_output_dir when directory is already chosen in 'each' mode", async () => {
    const calls = mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "pick_output_dir") {
        return { dirLabel: "already-chosen" };
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));
    // Manually pick folder first
    fireEvent.click(screen.getByRole("button", { name: "フォルダを選ぶ" }));
    await waitFor(() => {
      expect(screen.getByText("already-chosen")).toBeInTheDocument();
    });

    calls.length = 0; // reset call log

    const startBtn = screen.getByRole("button", { name: "変換を開始" });
    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "start_images_to_pdfs",
        args: {
          ids: [1],
          pageSize: "fit",
          orientation: "auto",
          pdfA: false,
          password: null,
        },
      });
    });

    expect(calls.some((c) => c.cmd === "pick_output_dir")).toBe(false);
  });

  describe("a start refused because of the output folder", () => {
    const MISSING_MESSAGE =
      "保存先フォルダが見つかりません。フォルダを選び直してください";
    const NOT_WRITABLE_MESSAGE = "保存先フォルダに書き込めません";

    /**
     * Answers the commands of an "each" conversion. `startAnswers` are the
     * answers of `start_images_to_pdfs` in turn, `pickAnswers` those of
     * `pick_output_dir`; the last one repeats.
     */
    function mockEach(
      startAnswers: (() => unknown)[],
      pickAnswers: (() => unknown)[],
    ): IpcCall[] {
      let starts = 0;
      let picks = 0;
      return mockAppIpc((cmd) => {
        if (cmd === "add_images") {
          const result: AddResult<ImageItem> = {
            added: [sampleImage1],
            skipped: { unsupported: 0, folders: 0, duplicates: 0 },
          };
          return result;
        }
        if (cmd === "get_thumbnail") {
          return [137, 80, 78, 71];
        }
        if (cmd === "start_images_to_pdfs") {
          const answer =
            startAnswers[Math.min(starts, startAnswers.length - 1)];
          starts += 1;
          return answer();
        }
        if (cmd === "pick_output_dir") {
          const answer = pickAnswers[Math.min(picks, pickAnswers.length - 1)];
          picks += 1;
          return answer();
        }
        return undefined;
      });
    }

    async function chooseFolderAndStart() {
      renderHarness();
      fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
      await screen.findByText("photo.jpg");
      fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));
      fireEvent.click(screen.getByRole("button", { name: "フォルダを選ぶ" }));
      await screen.findByText("old-folder");
      fireEvent.click(screen.getByRole("button", { name: "変換を開始" }));
    }

    const countOf = (calls: IpcCall[], cmd: string) =>
      calls.filter((call) => call.cmd === cmd).length;

    it("forgets a folder that is gone without opening the folder dialog", async () => {
      const calls = mockEach(
        [() => Promise.reject({ code: "OutputDirMissing", detail: null })],
        [() => ({ dirLabel: "old-folder" })],
      );

      await chooseFolderAndStart();

      expect(await screen.findByTestId("error-display")).toHaveTextContent(
        MISSING_MESSAGE,
      );
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: "変換を開始" }),
        ).toBeEnabled();
      });
      expect(screen.getAllByText(MISSING_MESSAGE)).toHaveLength(1);
      expect(screen.getByTestId("output-dir-name")).toHaveTextContent("未選択");
      // Only the pick that chose the folder in the first place.
      expect(countOf(calls, "pick_output_dir")).toBe(1);
      expect(countOf(calls, "start_images_to_pdfs")).toBe(1);
      expect(
        within(screen.getByTestId("error-display")).queryByRole("button"),
      ).toBeNull();
    });

    it("asks for a folder on the next start after a folder was gone", async () => {
      const calls = mockEach(
        [
          () => Promise.reject({ code: "OutputDirMissing", detail: null }),
          () => undefined,
        ],
        [
          () => ({ dirLabel: "old-folder" }),
          () => ({ dirLabel: "new-folder" }),
        ],
      );

      await chooseFolderAndStart();
      await screen.findByText(MISSING_MESSAGE);
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: "変換を開始" }),
        ).toBeEnabled();
      });

      fireEvent.click(screen.getByRole("button", { name: "変換を開始" }));

      await waitFor(() => {
        expect(countOf(calls, "start_images_to_pdfs")).toBe(2);
      });
      expect(countOf(calls, "pick_output_dir")).toBe(2);
      expect(screen.getByTestId("output-dir-name")).toHaveTextContent(
        "new-folder",
      );
      expect(screen.queryByText(MISSING_MESSAGE)).toBeNull();
    });

    it("shows that the folder cannot be written to and starts nothing else", async () => {
      const calls = mockEach(
        [() => Promise.reject({ code: "OutputDirNotWritable", detail: null })],
        [() => ({ dirLabel: "old-folder" })],
      );

      await chooseFolderAndStart();

      expect(await screen.findByText(NOT_WRITABLE_MESSAGE)).toBeInTheDocument();
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: "変換を開始" }),
        ).toBeEnabled();
      });
      expect(screen.getAllByText(NOT_WRITABLE_MESSAGE)).toHaveLength(1);
      expect(screen.getByTestId("error-display")).toHaveTextContent(
        NOT_WRITABLE_MESSAGE,
      );
      expect(countOf(calls, "start_images_to_pdfs")).toBe(1);
      expect(countOf(calls, "pick_output_dir")).toBe(1);
      expect(screen.getByTestId("output-dir-name")).toHaveTextContent(
        "old-folder",
      );
      expect(
        within(screen.getByTestId("error-display")).queryByRole("button"),
      ).toBeNull();
    });
  });

  it("applies is-dragging, is-drop-after, and is-drop-before during drag, and cleans up after drop", async () => {
    mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1, sampleImage2, sampleImage3],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    const rows = screen.getAllByRole("listitem");
    // Row 0: photo.jpg, Row 1: diagram.png, Row 2: corrupt.png

    // Drag row 0 down over row 1
    fireEvent.pointerDown(rows[0], { button: 0 });
    expect(rows[0]).toHaveClass("is-dragging");

    fireEvent.pointerMove(rows[1]);
    expect(rows[0]).toHaveClass("is-dragging");
    expect(rows[1]).toHaveClass("is-drop-after");
    expect(rows[1]).not.toHaveClass("is-drop-before");

    // Drag row 0 down over row 2
    fireEvent.pointerMove(rows[2]);
    expect(rows[1]).not.toHaveClass("is-drop-after");
    expect(rows[2]).toHaveClass("is-drop-after");

    // Drag back over row 0 (original position: no drop indicator)
    fireEvent.pointerMove(rows[0]);
    expect(rows[0]).toHaveClass("is-dragging");
    expect(rows[0]).not.toHaveClass("is-drop-before");
    expect(rows[0]).not.toHaveClass("is-drop-after");

    // Release
    fireEvent.pointerUp(rows[0]);
    expect(rows[0]).not.toHaveClass("is-dragging");
    expect(rows[1]).not.toHaveClass("is-drop-after");
    expect(rows[2]).not.toHaveClass("is-drop-after");

    // Now drag row 2 up over row 1
    fireEvent.pointerDown(rows[2], { button: 0 });
    expect(rows[2]).toHaveClass("is-dragging");

    fireEvent.pointerMove(rows[1]);
    expect(rows[1]).toHaveClass("is-drop-before");
    expect(rows[1]).not.toHaveClass("is-drop-after");

    fireEvent.pointerUp(rows[1]);
    expect(rows[1]).not.toHaveClass("is-drop-before");
    expect(rows[2]).not.toHaveClass("is-dragging");
  });

  it("cancels drag on pointercancel without reordering items and clears drop indicators", async () => {
    mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1, sampleImage2],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    let rows = screen.getAllByRole("listitem");
    // Row 0: photo.jpg, Row 1: diagram.png

    // Drag row 0 over row 1
    fireEvent.pointerDown(rows[0], { button: 0 });
    expect(rows[0]).toHaveClass("is-dragging");

    fireEvent.pointerMove(rows[1]);
    expect(rows[1]).toHaveClass("is-drop-after");

    // Send pointercancel
    const list = screen.getByRole("list");
    fireEvent.pointerCancel(list);

    // Order remains unchanged: photo.jpg is still first, diagram.png is second
    rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("photo.jpg");
    expect(rows[1]).toHaveTextContent("diagram.png");

    // Indicators are completely cleared
    expect(rows[0]).not.toHaveClass("is-dragging");
    expect(rows[1]).not.toHaveClass("is-drop-after");
    expect(rows[1]).not.toHaveClass("is-drop-before");
  });

  it("keeps focus on moved row after Alt + Up and Alt + Down keyboard reordering", async () => {
    mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1, sampleImage2],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    let rows = screen.getAllByRole("listitem");
    // Row 0 is photo.jpg, Row 1 is diagram.png
    rows[0].focus();
    expect(rows[0]).toHaveFocus();

    // Blur first so that only the focus restoration logic moves focus
    rows[0].blur();
    expect(rows[0]).not.toHaveFocus();

    // Alt + Down moves photo.jpg to row 1
    fireEvent.keyDown(rows[0], { key: "ArrowDown", altKey: true });

    rows = screen.getAllByRole("listitem");
    expect(rows[1]).toHaveTextContent("photo.jpg");
    expect(rows[1]).toHaveFocus();

    // Blur first so that only the focus restoration logic moves focus
    rows[1].blur();
    expect(rows[1]).not.toHaveFocus();

    // Alt + Up moves photo.jpg back to row 0
    fireEvent.keyDown(rows[1], { key: "ArrowUp", altKey: true });

    rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("photo.jpg");
    expect(rows[0]).toHaveFocus();
  });

  it("renders thumbnails and remove buttons in 'each' mode table, and handles removal and conversion disable", async () => {
    let resolveConversion: () => void = () => {};
    const calls = mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1, sampleImage3], // photo.jpg (ok) and corrupt.png (error)
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      if (cmd === "remove_items") {
        return undefined;
      }
      if (cmd === "start_images_to_pdfs") {
        return new Promise<void>((resolve) => {
          resolveConversion = resolve;
        });
      }
      if (cmd === "pick_output_dir") {
        return { dirLabel: "out" };
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    // Switch to each mode
    fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));

    // Check table headers: "ファイル名", "保存するファイル名", "状態", "操作"
    expect(screen.getByText("操作")).toBeInTheDocument();

    // Both rows have thumbnails (img or placeholder svg)
    const photoThumb = screen.getByRole("img", {
      name: "photo.jpgのサムネイル",
    });
    expect(photoThumb).toBeInTheDocument();
    const corruptThumb = screen.getByRole("img", {
      name: "corrupt.pngのサムネイル",
    });
    expect(corruptThumb).toBeInTheDocument();

    // Both rows have "外す" button enabled before conversion
    const removeButtons = screen.getAllByRole("button", { name: "外す" });
    expect(removeButtons).toHaveLength(2);
    expect(removeButtons[0]).toBeEnabled();
    expect(removeButtons[1]).toBeEnabled();

    // Click "外す" on corrupt.png (second row)
    fireEvent.click(removeButtons[1]);
    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "remove_items",
        args: { ids: [3] },
      });
    });
    await waitFor(() => {
      expect(screen.queryByText("corrupt.png")).not.toBeInTheDocument();
    });

    // Start conversion
    const startBtn = screen.getByRole("button", { name: "変換を開始" });
    fireEvent.click(startBtn);

    // During conversion: "外す" is disabled
    await waitFor(() => {
      const remainingRemoveBtn = screen.getByRole("button", { name: "外す" });
      expect(remainingRemoveBtn).toBeDisabled();
    });

    // Complete job
    await act(async () => {
      resolveConversion();
      await emit(JOB_FINISHED_EVENT, {
        succeeded: 1,
        failed: 0,
        noPages: 0,
        unprocessed: 0,
        cancelled: false,
      } satisfies JobFinishedPayload);
    });

    // After conversion: "外す" is enabled again
    const postJobRemoveBtn = screen.getByRole("button", { name: "外す" });
    expect(postJobRemoveBtn).toBeEnabled();
  });

  it("retains row and displays error when remove in table fails", async () => {
    mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      if (cmd === "remove_items") {
        throw { code: "Failed", detail: "failed to remove item" };
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    // Switch to each mode
    fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));

    const removeBtn = screen.getByRole("button", { name: "外す" });
    fireEvent.click(removeBtn);

    // Item remains in table and error alert is displayed
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
  });

  it("disables list actions and settings during conversion", async () => {
    let resolveConversion: () => void = () => {};
    mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1, sampleImage2],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "pick_output_dir") {
        return { dirLabel: "out" };
      }
      if (cmd === "start_images_to_pdfs") {
        return new Promise<void>((resolve) => {
          resolveConversion = resolve;
        });
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    // Switch to each mode, pick dir, and select A4 so orientation controls appear
    fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));
    fireEvent.click(screen.getByRole("button", { name: "フォルダを選ぶ" }));
    await waitFor(() => {
      expect(screen.getByText("out")).toBeInTheDocument();
    });
    fireEvent.change(screen.getByRole("combobox", { name: "ページの大きさ" }), {
      target: { value: "a4" },
    });

    // Start conversion
    fireEvent.click(screen.getByRole("button", { name: "変換を開始" }));

    // Now conversion is active!
    // 1. The controls say they are locked by being disabled, not in words
    expect(
      screen.queryByText("変換中は設定を変えられません"),
    ).not.toBeInTheDocument();

    // 2. Settings controls are disabled
    expect(screen.getByRole("button", { name: "1つのPDF" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "1枚ずつ別PDF" })).toBeDisabled();
    expect(
      screen.getByRole("combobox", { name: "ページの大きさ" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "自動" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "縦" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "横" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "フォルダを選ぶ" }),
    ).toBeDisabled();

    // 3. List action buttons are disabled
    expect(
      screen.getAllByRole("button", { name: "画像を追加" })[0],
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "フォルダを追加" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "すべて外す" })).toBeDisabled();

    // Complete job
    await act(async () => {
      resolveConversion();
    });
  });

  it("sets tabIndex 0 before conversion and removes tabIndex during conversion", async () => {
    let resolveConversion: () => void = () => {};
    mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      if (cmd === "save_merged_pdf") {
        return new Promise<{ savedName: string }>((resolve) => {
          resolveConversion = () => resolve({ savedName: "merged.pdf" });
        });
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    // Before conversion: rows have tabindex="0"
    const rowBefore = screen.getByRole("listitem");
    expect(rowBefore).toHaveAttribute("tabindex", "0");

    // Start conversion
    fireEvent.click(screen.getByRole("button", { name: "PDFを保存" }));

    // During conversion: rows do not have tabindex attribute
    await waitFor(() => {
      const rowDuring = screen.getByRole("listitem");
      expect(rowDuring).not.toHaveAttribute("tabindex");
    });

    // Complete job
    await act(async () => {
      resolveConversion();
      await emit(JOB_FINISHED_EVENT, {
        succeeded: 1,
        failed: 0,
        noPages: 0,
        unprocessed: 0,
        cancelled: false,
      } satisfies JobFinishedPayload);
    });

    // After conversion: rows have tabindex="0" again
    await waitFor(() => {
      const rowAfter = screen.getByRole("listitem");
      expect(rowAfter).toHaveAttribute("tabindex", "0");
    });
  });

  it("switches to 'キャンセル中…' immediately when cancel button is clicked", async () => {
    let resolveCancel: () => void = () => {};
    const calls = mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "save_merged_pdf") {
        return new Promise(() => {});
      }
      if (cmd === "cancel_job") {
        return new Promise<void>((resolve) => {
          resolveCancel = resolve;
        });
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    // Start conversion
    fireEvent.click(screen.getByRole("button", { name: "PDFを保存" }));

    // Progress arrives
    await act(async () => {
      await emit(JOB_PROGRESS_EVENT, {
        done: 0,
        total: 1,
        current: "photo.jpg",
      } satisfies JobProgressPayload);
    });

    // Cancel button is in footer
    const cancelBtn = screen.getByRole("button", { name: "キャンセル" });
    expect(cancelBtn).toBeInTheDocument();

    // Click cancel
    fireEvent.click(cancelBtn);

    // Immediately changes to "キャンセル中…" and is disabled
    expect(
      screen.getByRole("button", { name: "キャンセル中…" }),
    ).toBeDisabled();
    expect(calls).toContainEqual({ cmd: "cancel_job", args: {} });

    await act(async () => {
      resolveCancel();
    });
  });

  it("displays status symbols (✓ / ✕) and job completion summary with saved name", async () => {
    mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1, sampleImage2],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "pick_output_dir") {
        return { dirLabel: "out" };
      }
      if (cmd === "start_images_to_pdfs") {
        return undefined;
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    // Switch to each mode
    fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));
    fireEvent.click(screen.getByRole("button", { name: "フォルダを選ぶ" }));
    await waitFor(() => {
      expect(screen.getByText("out")).toBeInTheDocument();
    });

    // Table headers are displayed
    expect(screen.getByText("ファイル名")).toBeInTheDocument();
    expect(screen.getByText("保存するファイル名")).toBeInTheDocument();
    expect(screen.getByText("状態")).toBeInTheDocument();

    // Initially output filename shows "—"
    const dashes = screen.getAllByText("—");
    expect(dashes.length).toBeGreaterThan(0);

    // Start conversion
    fireEvent.click(screen.getByRole("button", { name: "変換を開始" }));

    // Emit progress
    await act(async () => {
      await emit(JOB_PROGRESS_EVENT, {
        done: 0,
        total: 2,
        current: "photo.jpg",
      } satisfies JobProgressPayload);
    });

    // Emit item 1 ok
    await act(async () => {
      await emit(JOB_ITEM_EVENT, {
        id: 1,
        status: "ok",
        outputs: ["photo.pdf"],
      });
    });

    // Item 1 shows output filename and ✓ symbol
    expect(screen.getByText("photo.pdf")).toBeInTheDocument();
    expect(screen.getByText("✓ 完了")).toBeInTheDocument();

    // Emit item 2 failed
    await act(async () => {
      await emit(JOB_ITEM_EVENT, {
        id: 2,
        status: "failed",
        outputs: [],
      });
    });

    // Item 2 shows ✕ symbol
    expect(screen.getByText("✕ 失敗")).toBeInTheDocument();

    // Emit job finished
    await act(async () => {
      await emit(JOB_FINISHED_EVENT, {
        succeeded: 1,
        failed: 1,
        noPages: 0,
        unprocessed: 0,
        cancelled: false,
      } satisfies JobFinishedPayload);
    });

    // Summary above table is displayed
    expect(
      screen.getByText("変換が終わりました：成功 1件 · 失敗 1件"),
    ).toBeInTheDocument();
  });

  it("retains items in list and displays error when remove_items IPC fails", async () => {
    const calls = mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        const result: AddResult<ImageItem> = {
          added: [sampleImage1, sampleImage2],
          skipped: { unsupported: 1, folders: 0, duplicates: 0 },
        };
        return result;
      }
      if (cmd === "remove_items") {
        throw { code: "Failed", detail: "failed to remove item" };
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    // Add images
    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
      expect(screen.getByText("diagram.png")).toBeInTheDocument();
    });
    expect(screen.getByText("（対象外：非対応 1件）")).toBeInTheDocument();

    // 1. Try removing first item (photo.jpg)
    const removeButtons = screen.getAllByRole("button", {
      name: "一覧から外す",
    });
    fireEvent.click(removeButtons[0]);

    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "remove_items",
        args: { ids: [1] },
      });
    });

    // Item remains in the list, and error is shown
    expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    expect(screen.getByText("diagram.png")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();

    // Dismiss the error before testing clear all
    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // 2. Try clearing all items
    const clearAllBtn = screen.getByRole("button", { name: "すべて外す" });
    fireEvent.click(clearAllBtn);

    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "remove_items",
        args: { ids: [1, 2] },
      });
    });

    // Items and skipped note remain in the list, not reverted to DropZone, and error is shown
    expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    expect(screen.getByText("diagram.png")).toBeInTheDocument();
    expect(screen.queryByTestId("drop-zone")).not.toBeInTheDocument();
    expect(screen.getByText("（対象外：非対応 1件）")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  describe("notes that were dropped", () => {
    const DROPPED_JA = [
      "並べた順に 1ページずつ入れて、1つのPDF にします",
      "画像ごとに PDF を作ります",
      "ドラッグか ↑↓ ボタンで並べ替えられます",
      "変換中は設定を変えられません",
      /画質は変わりません/,
    ];
    const DROPPED_EN = [
      "Combines all images in order into a single PDF",
      "Creates a PDF for each image",
      "Drag or use ↑↓ buttons to reorder",
      "Settings cannot be changed during conversion",
      /Quality is unchanged/,
    ];

    function mockTwoImages() {
      mockAppIpc((cmd) => {
        if (cmd === "add_images") {
          const result: AddResult<ImageItem> = {
            added: [sampleImage1, sampleImage2],
            skipped: { unsupported: 0, folders: 0, duplicates: 0 },
          };
          return result;
        }
        if (cmd === "get_thumbnail") {
          return [137, 80, 78, 71];
        }
        return undefined;
      });
    }

    it.each([
      ["ja-JP", "画像を追加", "1枚ずつ別PDF", DROPPED_JA],
      ["en-US", "Add images", "Each image", DROPPED_EN],
    ])("says none of them in %s", async (lang, add, each, dropped) => {
      mockTwoImages();
      renderHarness(lang);
      fireEvent.click(screen.getByRole("button", { name: add }));
      await screen.findByText("photo.jpg");

      for (const text of dropped) {
        expect(screen.queryByText(text)).not.toBeInTheDocument();
      }
      fireEvent.click(screen.getByRole("button", { name: each }));
      for (const text of dropped) {
        expect(screen.queryByText(text)).not.toBeInTheDocument();
      }
    });

    it("keeps the first half of the note under 'Same as image'", () => {
      mockTwoImages();
      renderHarness("ja-JP");

      expect(
        screen.getByText("余白なしで画像サイズのページにします"),
      ).toBeVisible();
    });
  });

  describe("summary of 'Single PDF'", () => {
    /**
     * Runs "PDFを保存" the way the backend does: the item results and
     * `job-finished` arrive first, then the command resolves with `result`.
     */
    async function mergeAndFinish(
      finished: JobFinishedPayload,
      result: unknown,
      items: JobItemPayload[] = [
        { id: 1, status: "ok", outputs: [] },
        { id: 2, status: "ok", outputs: [] },
      ],
      lang = "ja-JP",
      addedImages: ImageItem[] = [sampleImage1, sampleImage2],
    ) {
      let resolveSave: (value: unknown) => void = () => {};
      mockAppIpc((cmd) => {
        if (cmd === "add_images") {
          const added: AddResult<ImageItem> = {
            added: addedImages,
            skipped: { unsupported: 0, folders: 0, duplicates: 0 },
          };
          return added;
        }
        if (cmd === "save_merged_pdf") {
          return new Promise((resolve) => {
            resolveSave = resolve;
          });
        }
        if (cmd === "get_thumbnail") {
          return [137, 80, 78, 71];
        }
        return undefined;
      });
      renderHarness(lang);
      fireEvent.click(
        screen.getByRole("button", {
          name: lang === "ja-JP" ? "画像を追加" : "Add images",
        }),
      );
      await screen.findByText(addedImages[0]?.name ?? "photo.jpg");

      fireEvent.click(
        screen.getByRole("button", {
          name: lang === "ja-JP" ? "PDFを保存" : "Save PDF",
        }),
      );
      await act(async () => {
        for (const item of items) {
          await emit(JOB_ITEM_EVENT, item);
        }
        await emit(JOB_FINISHED_EVENT, finished);
      });
      await act(async () => {
        resolveSave(result);
      });
    }

    const NOTHING: JobFinishedPayload = {
      succeeded: 0,
      failed: 0,
      noPages: 0,
      unprocessed: 0,
      cancelled: false,
    };

    it("counts the pages of the PDF and adds the images that failed", async () => {
      const tenPageTiff: ImageItem = {
        ...sampleImage1,
        id: 1,
        name: "scan.tif",
        format: "tiff",
        pageCount: 10,
      };
      await mergeAndFinish(
        { ...NOTHING, succeeded: 1, failed: 1 },
        { savedName: "merged.pdf" },
        [
          { id: 1, status: "ok", outputs: [] },
          { id: 2, status: "failed", outputs: [] },
        ],
        "ja-JP",
        [tenPageTiff, sampleImage2],
      );

      expect(await screen.findByRole("status")).toHaveTextContent(
        "変換が終わりました：10ページのPDFを保存しました · 失敗 1枚",
      );
      expect(screen.queryByText(/merged\.pdf/)).not.toBeInTheDocument();
    });

    it("says only the pages when no image failed", async () => {
      await mergeAndFinish(
        { ...NOTHING, succeeded: 2 },
        { savedName: "merged.pdf" },
      );

      expect(await screen.findByRole("status")).toHaveTextContent(
        /^変換が終わりました：2ページのPDFを保存しました$/,
      );
    });

    it("keeps the count of failures and the failed rows when every image failed", async () => {
      await mergeAndFinish({ ...NOTHING, failed: 2 }, { savedName: null }, [
        { id: 1, status: "failed", outputs: [] },
        { id: 2, status: "failed", outputs: [] },
      ]);

      expect(screen.getByRole("status")).toHaveTextContent(
        /^変換が終わりました：失敗 2件$/,
      );
      expect(screen.getAllByText("✕ 失敗")).toHaveLength(2);
    });

    it("keeps the cancelled summary and the cancelled rows when the merge was cancelled", async () => {
      await mergeAndFinish(
        { ...NOTHING, unprocessed: 2, cancelled: true },
        { savedName: null },
        [
          { id: 1, status: "ok", outputs: [] },
          { id: 2, status: "ok", outputs: [] },
        ],
      );

      expect(screen.getByRole("status")).toHaveTextContent(
        /^キャンセルしました：PDFは保存していません$/,
      );
      expect(screen.getAllByText("キャンセル")).toHaveLength(2);
      expect(screen.queryByText("✓ 完了")).not.toBeInTheDocument();
    });

    it("says in English that the PDF was not saved", async () => {
      await mergeAndFinish(
        { ...NOTHING, unprocessed: 2, cancelled: true },
        { savedName: null },
        [],
        "en-US",
      );

      expect(screen.getByRole("status")).toHaveTextContent(
        /^Cancelled: the PDF was not saved$/,
      );
    });

    it("shows no result when the save dialog was cancelled", async () => {
      mockAppIpc((cmd) => {
        if (cmd === "add_images") {
          const added: AddResult<ImageItem> = {
            added: [sampleImage1, sampleImage2],
            skipped: { unsupported: 0, folders: 0, duplicates: 0 },
          };
          return added;
        }
        if (cmd === "save_merged_pdf") {
          return null;
        }
        if (cmd === "get_thumbnail") {
          return [137, 80, 78, 71];
        }
        return undefined;
      });
      renderHarness();
      fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
      await screen.findByText("photo.jpg");

      fireEvent.click(screen.getByRole("button", { name: "PDFを保存" }));

      await waitFor(() =>
        expect(screen.getByRole("button", { name: "PDFを保存" })).toBeEnabled(),
      );
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(screen.getByText("2ページのPDFになります")).toBeInTheDocument();
    });
  });

  it("does not contain full-width parentheses in the skipped notice in English locale, and does not show the saved name", async () => {
    mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        const result: AddResult<ImageItem> = {
          added: [sampleImage1, sampleImage2],
          skipped: {
            unsupported: 1,
            folders: 1,
            duplicates: 0,
          },
        };
        return result;
      }
      if (cmd === "save_merged_pdf") {
        return { savedName: "merged.pdf" };
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness("en-US");

    // Add images in English locale
    fireEvent.click(screen.getByRole("button", { name: "Add images" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    // Skipped notice has half-width parentheses and no full-width parentheses
    const skippedNotice = screen.getByText("(1 unsupported, 1 folder skipped)");
    expect(skippedNotice).toBeInTheDocument();
    expect(skippedNotice.textContent).not.toMatch(/[（）]/);

    // Save PDF
    fireEvent.click(screen.getByRole("button", { name: "Save PDF" }));

    // Finish job
    await act(async () => {
      await emit(JOB_ITEM_EVENT, { id: 1, status: "ok", outputs: [] });
      await emit(JOB_ITEM_EVENT, { id: 2, status: "ok", outputs: [] });
      await emit(JOB_FINISHED_EVENT, {
        succeeded: 2,
        failed: 0,
        noPages: 0,
        unprocessed: 0,
        cancelled: false,
      } satisfies JobFinishedPayload);
    });

    // The summary counts the pages of the PDF and does not name the file
    expect(
      await screen.findByText("Conversion finished: Saved a 2-page PDF"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/merged\.pdf/)).not.toBeInTheDocument();
  });

  it("renders page size select with all 8 choices in order in Japanese", async () => {
    mockAppIpc(() => undefined);
    renderHarness();

    const selectJa = screen.getByRole("combobox", { name: "ページの大きさ" });
    const optionsJa = Array.from(selectJa.querySelectorAll("option")).map(
      (o) => ({
        value: o.value,
        label: o.textContent,
      }),
    );
    expect(optionsJa).toEqual([
      { value: "fit", label: "画像と同じ大きさ" },
      { value: "a3", label: "A3 (297 × 420 mm)" },
      { value: "a4", label: "A4 (210 × 297 mm)" },
      { value: "a5", label: "A5 (148 × 210 mm)" },
      { value: "jisB4", label: "B4 (257 × 364 mm)" },
      { value: "jisB5", label: "B5 (182 × 257 mm)" },
      { value: "letter", label: "Letter (8.5 × 11 in)" },
      { value: "legal", label: "Legal (8.5 × 14 in)" },
    ]);
  });

  it("says 'image' for one and 'images' for several in English", async () => {
    let added = [sampleImage1];
    mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        const result: AddResult<ImageItem> = {
          added,
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
        return result;
      }
      return undefined;
    });
    renderHarness("en-US");

    fireEvent.click(screen.getByRole("button", { name: "Add images" }));
    expect(await screen.findByText("1 image")).toBeInTheDocument();

    added = [sampleImage2];
    fireEvent.click(screen.getByRole("button", { name: "Add images" }));
    expect(await screen.findByText("2 images")).toBeInTheDocument();
  });

  it("renders page size select with all 8 choices in order in English", async () => {
    mockAppIpc(() => undefined);
    renderHarness("en-US");

    const selectEn = screen.getByRole("combobox", { name: "Page size" });
    const optionsEn = Array.from(selectEn.querySelectorAll("option")).map(
      (o) => ({
        value: o.value,
        label: o.textContent,
      }),
    );
    expect(optionsEn).toEqual([
      { value: "fit", label: "Same as image" },
      { value: "a3", label: "A3 (297 × 420 mm)" },
      { value: "a4", label: "A4 (210 × 297 mm)" },
      { value: "a5", label: "A5 (148 × 210 mm)" },
      { value: "jisB4", label: "B4 (257 × 364 mm)" },
      { value: "jisB5", label: "B5 (182 × 257 mm)" },
      { value: "letter", label: "Letter (8.5 × 11 in)" },
      { value: "legal", label: "Legal (8.5 × 14 in)" },
    ]);
  });

  it("controls paper size and orientation, hints, and retains orientation when switching sizes", async () => {
    const calls = mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        const result: AddResult<ImageItem> = {
          added: [sampleImage1],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
        return result;
      }
      if (cmd === "save_merged_pdf") {
        return { savedName: "merged.pdf" };
      }
      return undefined;
    });

    renderHarness();

    // In default "fit" mode, the orientation control is shown but disabled,
    // with the reason instead of the "auto" hint
    for (const name of ["自動", "縦", "横"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    expect(
      screen.getByText("用紙サイズを選ぶと設定できます"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("横長の画像は横、それ以外は縦にします"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("余白なしで画像サイズのページにします"),
    ).toBeInTheDocument();

    const pageSizeSelect = screen.getByRole("combobox", {
      name: "ページの大きさ",
    });

    // Select "A4"
    fireEvent.change(pageSizeSelect, { target: { value: "a4" } });
    expect(screen.getByText("余白を付けて用紙に収めます")).toBeInTheDocument();

    // Orientation control is now enabled, defaulting to "自動"
    const autoBtn = screen.getByRole("button", { name: "自動" });
    const portraitBtn = screen.getByRole("button", { name: "縦" });
    const landscapeBtn = screen.getByRole("button", { name: "横" });
    expect(autoBtn).toHaveAttribute("aria-pressed", "true");
    expect(portraitBtn).toHaveAttribute("aria-pressed", "false");
    expect(landscapeBtn).toHaveAttribute("aria-pressed", "false");
    expect(autoBtn).toBeEnabled();
    expect(
      screen.queryByText("用紙サイズを選ぶと設定できます"),
    ).not.toBeInTheDocument();

    // Hint is shown for "auto"
    expect(
      screen.getByText("横長の画像は横、それ以外は縦にします"),
    ).toBeInTheDocument();

    // Click "縦"
    fireEvent.click(portraitBtn);
    expect(portraitBtn).toHaveAttribute("aria-pressed", "true");
    expect(autoBtn).toHaveAttribute("aria-pressed", "false");
    // Hint is hidden for "portrait"
    expect(
      screen.queryByText("横長の画像は横、それ以外は縦にします"),
    ).not.toBeInTheDocument();

    // Switch to another paper size "jisB5" - orientation selection (portrait) is retained!
    fireEvent.change(pageSizeSelect, { target: { value: "jisB5" } });
    expect(screen.getByRole("button", { name: "縦" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText("余白を付けて用紙に収めます")).toBeInTheDocument();

    // Switch to "画像と同じ大きさ" (fit): the control stays in place, disabled,
    // still showing the choice
    fireEvent.change(pageSizeSelect, { target: { value: "fit" } });
    expect(screen.getByRole("button", { name: "縦" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "縦" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByText("用紙サイズを選ぶと設定できます"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("余白なしで画像サイズのページにします"),
    ).toBeInTheDocument();

    // Switch back to "jisB5" - orientation selection (portrait) is still retained!
    fireEvent.change(pageSizeSelect, { target: { value: "jisB5" } });
    expect(screen.getByRole("button", { name: "縦" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.queryByText("横長の画像は横、それ以外は縦にします"),
    ).not.toBeInTheDocument();

    // Add an image and click "PDFを保存" to verify args
    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "PDFを保存" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "save_merged_pdf",
        args: {
          ids: [1],
          pageSize: "jisB5",
          orientation: "portrait",
          pdfA: false,
          password: null,
        },
      });
    });
  });

  it("passes selected orientation to start_images_to_pdfs in each mode", async () => {
    const calls = mockAppIpc((cmd) => {
      if (cmd === "add_images") {
        return {
          added: [sampleImage1],
          skipped: { unsupported: 0, folders: 0, duplicates: 0 },
        };
      }
      if (cmd === "pick_output_dir") {
        return { dirLabel: "out" };
      }
      if (cmd === "start_images_to_pdfs") {
        return undefined;
      }
      if (cmd === "get_thumbnail") {
        return [137, 80, 78, 71];
      }
      return undefined;
    });

    renderHarness();

    fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
    await waitFor(() => {
      expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    });

    // Switch to each mode and pick dir
    fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));
    fireEvent.click(screen.getByRole("button", { name: "フォルダを選ぶ" }));
    await waitFor(() => {
      expect(screen.getByText("out")).toBeInTheDocument();
    });

    // Switch to Letter and select Landscape ("横")
    const pageSizeSelect = screen.getByRole("combobox", {
      name: "ページの大きさ",
    });
    fireEvent.change(pageSizeSelect, { target: { value: "letter" } });
    fireEvent.click(screen.getByRole("button", { name: "横" }));

    // Start conversion
    fireEvent.click(screen.getByRole("button", { name: "変換を開始" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        cmd: "start_images_to_pdfs",
        args: {
          ids: [1],
          pageSize: "letter",
          orientation: "landscape",
          pdfA: false,
          password: null,
        },
      });
    });
  });

  it("displays orientation controls and hints in English when language is en", async () => {
    mockAppIpc(() => undefined);
    renderHarness("en-US");

    // Same as image: the control is disabled with the reason
    expect(screen.getByRole("button", { name: "Auto" })).toBeDisabled();
    expect(
      screen.getByText("Available when a paper size is chosen"),
    ).toBeInTheDocument();

    // Select Letter
    const pageSizeSelect = screen.getByRole("combobox", { name: "Page size" });
    fireEvent.change(pageSizeSelect, { target: { value: "letter" } });

    // Group name "Orientation"
    expect(
      screen.getByRole("group", { name: "Orientation" }),
    ).toBeInTheDocument();

    // 3 choices
    expect(screen.getByRole("button", { name: "Auto" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Portrait" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Landscape" }),
    ).toBeInTheDocument();

    // 2 hints: paper hint and auto orientation hint
    expect(
      screen.getByText("Fits onto the paper with margins"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Landscape for wide images, portrait for the rest"),
    ).toBeInTheDocument();
  });

  describe("the PDF/A checkbox", () => {
    const addPhoto = async () => {
      fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
      await waitFor(() => {
        expect(screen.getByText("photo.jpg")).toBeInTheDocument();
      });
    };

    function mockOneImage(running?: { resolve: () => void }) {
      return mockAppIpc((cmd) => {
        if (cmd === "add_images") {
          return {
            added: [sampleImage1],
            skipped: { unsupported: 0, folders: 0, duplicates: 0 },
          };
        }
        if (cmd === "pick_output_dir") {
          return { dirLabel: "out" };
        }
        if (cmd === "start_images_to_pdfs" && running) {
          return new Promise<void>((resolve) => {
            running.resolve = resolve;
          });
        }
        if (cmd === "save_merged_pdf") {
          return { savedName: "merged.pdf" };
        }
        if (cmd === "get_thumbnail") {
          return [137, 80, 78, 71];
        }
        return undefined;
      });
    }

    it("starts at standard with no note, and shows the note only while chosen", () => {
      mockAppIpc(() => undefined);
      renderHarness();

      const pdfA = screen.getByRole("button", { name: "PDF/A" });
      const standard = screen.getByRole("button", { name: "標準" });
      expect(standard).toHaveAttribute("aria-pressed", "true");
      expect(pdfA).toHaveAttribute("aria-pressed", "false");
      expect(
        screen.queryByText("長期保存向けの形式です。CMYKの画像は使えません"),
      ).not.toBeInTheDocument();

      fireEvent.click(pdfA);
      expect(pdfA).toHaveAttribute("aria-pressed", "true");
      expect(
        screen.getByText("長期保存向けの形式です。CMYKの画像は使えません"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("長期保存向けの形式です。CMYKの画像は使えません"),
      ).toHaveClass("hint");

      fireEvent.click(standard);
      expect(pdfA).toHaveAttribute("aria-pressed", "false");
      expect(
        screen.queryByText("長期保存向けの形式です。CMYKの画像は使えません"),
      ).not.toBeInTheDocument();
    });

    it("sits under the orientation and above the output folder", async () => {
      mockOneImage();
      renderHarness();
      fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));

      const orientation = screen.getByRole("group", { name: "向き" });
      const box = screen.getByRole("group", { name: "PDFの形式" });
      const folder = screen.getByRole("button", { name: "フォルダを選ぶ" });
      expect(
        orientation.compareDocumentPosition(box) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        box.compareDocumentPosition(folder) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("says it in English", () => {
      mockAppIpc(() => undefined);
      renderHarness("en-US");

      expect(
        screen.getByRole("group", { name: "PDF format" }),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "PDF/A" }));
      expect(
        screen.getByText("For long-term archiving. CMYK images can't be used."),
      ).toBeInTheDocument();
    });

    it("sends the choice to save_merged_pdf", async () => {
      const calls = mockOneImage();
      renderHarness();
      await addPhoto();

      fireEvent.click(screen.getByRole("button", { name: "PDF/A" }));
      fireEvent.click(screen.getByRole("button", { name: "PDFを保存" }));
      await waitFor(() => {
        expect(calls).toContainEqual({
          cmd: "save_merged_pdf",
          args: {
            ids: [1],
            pageSize: "fit",
            orientation: "auto",
            pdfA: true,
            password: null,
          },
        });
      });
    });

    it("sends the choice to start_images_to_pdfs", async () => {
      const calls = mockOneImage();
      renderHarness();
      await addPhoto();

      fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));
      fireEvent.click(screen.getByRole("button", { name: "フォルダを選ぶ" }));
      await waitFor(() => {
        expect(screen.getByText("out")).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole("button", { name: "PDF/A" }));
      fireEvent.click(screen.getByRole("button", { name: "変換を開始" }));
      await waitFor(() => {
        expect(calls).toContainEqual({
          cmd: "start_images_to_pdfs",
          args: {
            ids: [1],
            pageSize: "fit",
            orientation: "auto",
            pdfA: true,
            password: null,
          },
        });
      });
    });

    it("cannot be changed during a conversion", async () => {
      const running = { resolve: () => {} };
      mockOneImage(running);
      renderHarness();
      await addPhoto();

      fireEvent.click(screen.getByRole("button", { name: "1枚ずつ別PDF" }));
      fireEvent.click(screen.getByRole("button", { name: "フォルダを選ぶ" }));
      await waitFor(() => {
        expect(screen.getByText("out")).toBeInTheDocument();
      });
      const box = screen.getByRole("button", { name: "PDF/A" });
      expect(box).toBeEnabled();

      fireEvent.click(screen.getByRole("button", { name: "変換を開始" }));
      expect(box).toBeDisabled();

      await act(async () => {
        running.resolve();
      });
    });
  });

  describe("row meta formatting for TIFF and multi-page items", () => {
    const singlePageTiff: ImageItem = {
      id: 10,
      name: "single.tif",
      width: 1000,
      height: 800,
      format: "tiff",
      pageCount: 1,
      bytes: 500000,
      error: null,
    };
    const multiPageTiff: ImageItem = {
      id: 11,
      name: "multi.tiff",
      width: 1728,
      height: 1143,
      format: "tiff",
      pageCount: 12,
      bytes: 1258291, // 1.2 MB
      error: null,
    };

    it("displays page count only for TIFF with 2 or more pages in Japanese", async () => {
      mockAppIpc((cmd) => {
        if (cmd === "add_images") {
          return {
            added: [singlePageTiff, multiPageTiff, sampleImage1],
            skipped: { unsupported: 0, folders: 0, duplicates: 0 },
          };
        }
        if (cmd === "get_thumbnail") {
          return [137, 80, 78, 71];
        }
        return undefined;
      });

      renderHarness("ja-JP");
      fireEvent.click(screen.getByRole("button", { name: "画像を追加" }));
      await screen.findByText("single.tif");

      // 1-page TIFF: no page count
      expect(
        screen.getByText("1000 × 800 · TIFF · 488 KB"),
      ).toBeInTheDocument();
      // 12-page TIFF: shows "12ページ"
      expect(
        screen.getByText("1728 × 1143 · TIFF · 12ページ · 1.2 MB"),
      ).toBeInTheDocument();
      // JPEG: no page count
      expect(
        screen.getByText("2480 × 3508 · JPEG · 1.2 MB"),
      ).toBeInTheDocument();
    });

    it("displays page count only for TIFF with 2 or more pages in English", async () => {
      mockAppIpc((cmd) => {
        if (cmd === "add_images") {
          return {
            added: [singlePageTiff, multiPageTiff, sampleImage1],
            skipped: { unsupported: 0, folders: 0, duplicates: 0 },
          };
        }
        if (cmd === "get_thumbnail") {
          return [137, 80, 78, 71];
        }
        return undefined;
      });

      renderHarness("en-US");
      fireEvent.click(screen.getByRole("button", { name: "Add images" }));
      await screen.findByText("single.tif");

      // 12-page TIFF in English: shows "12 pages"
      expect(
        screen.getByText("1728 × 1143 · TIFF · 12 pages · 1.2 MB"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("1000 × 800 · TIFF · 488 KB"),
      ).toBeInTheDocument();
    });
  });
});
