// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ColumnDivider } from "../../src/renderer/ui/ColumnDivider";
import { readColumnSplit } from "../../src/renderer/ui-preferences";
import { WorkspacePage } from "../../src/renderer/workspace/WorkspacePage";

const WIDTH = 1000;
const MIN_START = 300;

/** jsdom has no layout: the grid is 1000px wide at x=100, and the boundary follows --split down to a 300px minimum. */
beforeEach(() => {
  window.localStorage.clear();
  HTMLElement.prototype.setPointerCapture = vi.fn();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const grid = this.classList.contains("column-divider") ? this.parentElement! : undefined;
    if (!grid) return { left: 100, width: WIDTH } as DOMRect;
    const share =
      grid.dataset.split === undefined ? 0.6 : Number.parseFloat(grid.style.getPropertyValue("--split")) / 100;
    return { left: 100 + Math.max(MIN_START, share * WIDTH), width: 8 } as DOMRect;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const divider = () => screen.getByRole("separator");
const show = () =>
  render(
    <div data-testid="grid">
      <section />
      <ColumnDivider id="intro" label="調整寬度" />
      <section />
    </div>,
  );
const drag = (toX: number, fromX = 104) => {
  fireEvent.pointerDown(divider(), { pointerId: 1, button: 0, clientX: fromX });
  fireEvent.pointerMove(divider(), { pointerId: 1, clientX: toX });
  fireEvent.pointerUp(divider(), { pointerId: 1, clientX: toX });
};

describe("ColumnDivider", () => {
  it("starts with the page's own widths and describes the boundary", () => {
    show();
    expect(screen.getByTestId("grid")).not.toHaveAttribute("data-split");
    expect(divider()).toHaveAttribute("aria-orientation", "vertical");
    expect(divider()).toHaveAttribute("aria-valuenow", "60");
    expect(divider()).toHaveAccessibleName("調整寬度");
  });

  it("follows the pointer from the point where it was grabbed and remembers the share", () => {
    show();
    // The boundary is at x=700; it is grabbed 4px inside.
    drag(524, 704);
    expect(HTMLElement.prototype.setPointerCapture).toHaveBeenCalledWith(1);
    expect(screen.getByTestId("grid").style.getPropertyValue("--split")).toBe("42.00%");
    expect(divider()).toHaveAttribute("aria-valuenow", "42");
    expect(readColumnSplit("intro")).toBe(0.42);
    cleanup();
    show();
    expect(divider()).toHaveAttribute("aria-valuenow", "42");
  });

  it("stores the width that the minimum allows, so the next key press moves at once", () => {
    show();
    drag(120, 704);
    expect(readColumnSplit("intro")).toBe(0.3);
    fireEvent.keyDown(divider(), { key: "ArrowRight" });
    expect(divider()).toHaveAttribute("aria-valuenow", "32");
    fireEvent.keyDown(divider(), { key: "ArrowLeft" });
    expect(readColumnSplit("intro")).toBe(0.3);
  });

  it("measures the share without the page's own scrollbar", () => {
    show();
    const grid = screen.getByTestId("grid");
    // The mocked columns fill 900 of the 1000px; the rest is the scrollbar.
    Object.defineProperties(grid, { offsetWidth: { value: 1000 }, clientWidth: { value: 900 } });
    drag(554, 704);
    expect(grid.style.getPropertyValue("--split")).toBe("50.00%");
  });

  it("keeps the last position when the drag is cancelled by the system", () => {
    show();
    fireEvent.pointerDown(divider(), { pointerId: 1, button: 0, clientX: 704 });
    fireEvent.pointerMove(divider(), { pointerId: 1, clientX: 604 });
    fireEvent.lostPointerCapture(divider(), { pointerId: 1, clientX: 0 });
    expect(readColumnSplit("intro")).toBe(0.5);
    fireEvent.pointerMove(divider(), { pointerId: 1, clientX: 900 });
    expect(divider()).toHaveAttribute("aria-valuenow", "50");
  });

  it("keeps the browser from dragging the picture that the moving column brings under the pointer", () => {
    show();
    expect(fireEvent.mouseDown(divider())).toBe(false);
    expect(divider()).toHaveFocus();
  });

  it("does not store anything for a click, and a double-click restores the default", () => {
    show();
    drag(704, 704);
    expect(readColumnSplit("intro")).toBeUndefined();
    drag(524, 704);
    fireEvent.doubleClick(divider());
    expect(readColumnSplit("intro")).toBeUndefined();
    expect(screen.getByTestId("grid")).not.toHaveAttribute("data-split");
    expect(divider()).toHaveAttribute("aria-valuenow", "60");
  });

  it("is only in a page that has a second column, and leaves no width behind when that closes", () => {
    window.localStorage.setItem("scenerywalker.column-split.v1.page", "0.5");
    const page = (aside?: string) => (
      <WorkspacePage title="頁面" aside={aside} asideDivider={{ id: "page", label: "調整寬度" }}>
        內容
      </WorkspacePage>
    );
    const { rerender, container } = render(page("側欄"));
    const main = container.querySelector(".ws-page__main")!;
    expect(main).toHaveClass("ws-page__main--split");
    expect(main).toHaveAttribute("data-split");
    rerender(page());
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
    expect(main).not.toHaveAttribute("data-split");
    expect(main).not.toHaveClass("ws-page__main--split");
  });
});
