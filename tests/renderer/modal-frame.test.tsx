// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useModalFocus } from "../../src/renderer/modal-focus";
import { ConfirmProvider, useConfirm } from "../../src/renderer/ui/ConfirmProvider";
import { Modal } from "../../src/renderer/ui/Modal";

afterEach(cleanup);

function pressEscape() {
  fireEvent.keyDown(document.body, { key: "Escape" });
}

describe("Modal", () => {
  it("renders through a portal into document.body, not inside the caller's container", () => {
    const { container } = render(
      <div className="topbar" data-testid="host">
        <Modal title="版本與更新" onClose={vi.fn()}>
          內容
        </Modal>
      </div>,
    );
    const dialog = screen.getByRole("dialog", { name: "版本與更新" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(container.contains(dialog)).toBe(false);
    expect(document.body.contains(dialog)).toBe(true);
    expect(dialog.closest(".topbar")).toBeNull();
  });

  it("applies the size class and keeps header and footer outside the scrolling body", () => {
    render(
      <Modal title="大型" size="sheet" footer={<button type="button">OK，開始產出</button>} onClose={vi.fn()}>
        <p>主體</p>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog", { name: "大型" });
    expect(dialog).toHaveClass("ui-modal--sheet");
    const body = dialog.querySelector(".ui-modal__body")!;
    expect(body).toContainElement(screen.getByText("主體"));
    expect(body).not.toContainElement(screen.getByRole("button", { name: "OK，開始產出" }));
    expect(dialog.querySelector(".ui-modal__footer")).toContainElement(
      screen.getByRole("button", { name: "OK，開始產出" }),
    );
    expect(dialog.querySelector(".ui-modal__header")).toContainElement(screen.getByRole("button", { name: "關閉" }));
  });

  it("does nothing on Escape unless onEscape is provided", () => {
    const onClose = vi.fn();
    render(
      <Modal title="無 Esc" onClose={onClose}>
        x
      </Modal>,
    );
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Escape when opted in", () => {
    const onEscape = vi.fn();
    render(
      <Modal title="可 Esc" onClose={vi.fn()} onEscape={onEscape}>
        x
      </Modal>,
    );
    pressEscape();
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it("lets only the top-most modal handle Escape", () => {
    const lower = vi.fn();
    const upper = vi.fn();
    render(
      <>
        <Modal title="下層" onClose={vi.fn()} onEscape={lower}>
          a
        </Modal>
        <Modal title="上層" onClose={vi.fn()} onEscape={upper}>
          b
        </Modal>
      </>,
    );
    pressEscape();
    expect(upper).toHaveBeenCalledTimes(1);
    expect(lower).not.toHaveBeenCalled();
  });

  it("does not let a lower modal react while an upper dialog without onEscape is open", () => {
    const lower = vi.fn();
    render(
      <>
        <Modal title="下層" onClose={vi.fn()} onEscape={lower}>
          a
        </Modal>
        <Modal title="上層不處理" onClose={vi.fn()}>
          b
        </Modal>
      </>,
    );
    pressEscape();
    expect(lower).not.toHaveBeenCalled();
  });

  it("blocks Escape while busy and resumes afterwards", () => {
    const onEscape = vi.fn();
    const { rerender } = render(
      <Modal title="忙碌中" busy onClose={vi.fn()} onEscape={onEscape}>
        x
      </Modal>,
    );
    pressEscape();
    expect(onEscape).not.toHaveBeenCalled();
    rerender(
      <Modal title="忙碌中" busy={false} onClose={vi.fn()} onEscape={onEscape}>
        x
      </Modal>,
    );
    pressEscape();
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it("returns focus to the opener when it closes", async () => {
    function Harness() {
      useModalFocus();
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            開啟
          </button>
          {open && (
            <Modal title="焦點" onClose={() => setOpen(false)} onEscape={() => setOpen(false)}>
              <button type="button">內部按鈕</button>
            </Modal>
          )}
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "開啟" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", { name: "焦點" });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.click(within(dialog).getByRole("button", { name: "關閉" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("traps Tab inside the dialog", async () => {
    function Harness() {
      useModalFocus();
      return (
        <>
          <button type="button">外部</button>
          <Modal title="陷阱" onClose={vi.fn()} footer={<button type="button">最後</button>}>
            <button type="button">中間</button>
          </Modal>
        </>
      );
    }
    render(<Harness />);
    const dialog = await screen.findByRole("dialog", { name: "陷阱" });
    const last = within(dialog).getByRole("button", { name: "最後" });
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(within(dialog).getByRole("button", { name: "關閉" })).toHaveFocus();
  });
});

describe("useConfirm", () => {
  function Trigger({ onResult, tone }: { onResult: (value: boolean) => void; tone?: "danger" }) {
    const confirm = useConfirm();
    return (
      <button
        type="button"
        onClick={() =>
          void confirm({
            title: "移除自訂播放器",
            message: "只會移除設定。",
            confirmLabel: "移除",
            cancelLabel: "保留",
            tone,
          }).then(onResult)
        }
      >
        觸發
      </button>
    );
  }

  it("resolves true when the confirm verb is clicked and shows explicit labels", async () => {
    const onResult = vi.fn();
    render(
      <ConfirmProvider>
        <Trigger onResult={onResult} tone="danger" />
      </ConfirmProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "觸發" }));
    const dialog = await screen.findByRole("alertdialog", { name: "移除自訂播放器" });
    expect(within(dialog).getByText("只會移除設定。")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "移除" })).toHaveClass("btn--danger");
    fireEvent.click(within(dialog).getByRole("button", { name: "移除" }));
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(true));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("resolves false for the cancel verb, the close button and Escape", async () => {
    const onResult = vi.fn();
    render(
      <ConfirmProvider>
        <Trigger onResult={onResult} />
      </ConfirmProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "觸發" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "保留" }));
    await waitFor(() => expect(onResult).toHaveBeenLastCalledWith(false));

    fireEvent.click(screen.getByRole("button", { name: "觸發" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "關閉" }));
    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(2));
    expect(onResult).toHaveBeenLastCalledWith(false);

    fireEvent.click(screen.getByRole("button", { name: "觸發" }));
    await screen.findByRole("alertdialog");
    act(() => pressEscape());
    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(3));
    expect(onResult).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("returns focus to the element that opened the confirm after confirm, cancel and Escape", async () => {
    render(
      <ConfirmProvider>
        <Trigger onResult={vi.fn()} />
      </ConfirmProvider>,
    );
    const opener = screen.getByRole("button", { name: "觸發" });
    for (const close of [
      (d: HTMLElement) => fireEvent.click(within(d).getByRole("button", { name: "移除" })),
      (d: HTMLElement) => fireEvent.click(within(d).getByRole("button", { name: "保留" })),
      () => act(() => pressEscape()),
    ]) {
      opener.focus();
      fireEvent.click(opener);
      const dialog = await screen.findByRole("alertdialog");
      close(dialog);
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      await waitFor(() => expect(opener).toHaveFocus());
      (document.activeElement as HTMLElement | null)?.blur();
    }
  });

  it("queues a second request until the first is answered", async () => {
    const results: boolean[] = [];
    function Twice() {
      const confirm = useConfirm();
      return (
        <button
          type="button"
          onClick={() => {
            void confirm({ title: "第一個", message: "a", confirmLabel: "是一", cancelLabel: "否一" }).then((v) =>
              results.push(v),
            );
            void confirm({ title: "第二個", message: "b", confirmLabel: "是二", cancelLabel: "否二" }).then((v) =>
              results.push(v),
            );
          }}
        >
          兩個
        </button>
      );
    }
    render(
      <ConfirmProvider>
        <Twice />
      </ConfirmProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "兩個" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog", { name: "第一個" })).getByRole("button", { name: "是一" }),
    );
    fireEvent.click(
      within(await screen.findByRole("alertdialog", { name: "第二個" })).getByRole("button", { name: "否二" }),
    );
    await waitFor(() => expect(results).toEqual([true, false]));
  });

  it("declines without a provider instead of confirming silently", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const onResult = vi.fn();
    render(<Trigger onResult={onResult} />);
    fireEvent.click(screen.getByRole("button", { name: "觸發" }));
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(false));
  });
});
