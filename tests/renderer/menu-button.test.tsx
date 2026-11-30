// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MenuButton, type MenuEntry } from "../../src/renderer/ui/MenuButton";

afterEach(cleanup);

function setup(overrides: Partial<{ onSave: () => void; onOpen: () => void }> = {}) {
  const onSave = overrides.onSave ?? vi.fn();
  const onOpen = overrides.onOpen ?? vi.fn();
  const items: MenuEntry[] = [
    { kind: "header", id: "h", content: <strong>專案甲</strong> },
    { id: "save", label: "儲存專案", shortcut: "Ctrl+S", onSelect: onSave },
    { id: "off", label: "停用項目", disabled: true, onSelect: vi.fn() },
    { kind: "separator", id: "sep" },
    { id: "open", label: "開啟舊專案…", onSelect: onOpen },
  ];
  render(
    <div>
      <button type="button">前一個</button>
      <MenuButton label="檔案" items={items} />
      <p>外部區域</p>
    </div>,
  );
  return { onSave, onOpen, trigger: screen.getByRole("button", { name: "檔案" }) };
}

describe("MenuButton", () => {
  it("exposes menu-button semantics and renders the popup in a portal on <body>", () => {
    const { trigger } = setup();
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const menu = screen.getByRole("menu", { name: "檔案" });
    expect(trigger).toHaveAttribute("aria-controls", menu.id);
    expect(menu.parentElement).toBe(document.body);
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "儲存專案Ctrl+S",
      "停用項目",
      "開啟舊專案…",
    ]);
  });

  it("shows keyboard shortcuts without putting them in the accessible name", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    const save = screen.getByRole("menuitem", { name: "儲存專案" });
    expect(save).toHaveTextContent("Ctrl+S");
    expect(save).toHaveAttribute("aria-keyshortcuts", "Control+S");
  });

  it("opens with ArrowDown on the first item and ArrowUp on the last, skipping disabled items", () => {
    const { trigger } = setup();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "儲存專案" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "開啟舊專案…" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "儲存專案" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowUp" });
    expect(screen.getByRole("menuitem", { name: "開啟舊專案…" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Home" });
    expect(screen.getByRole("menuitem", { name: "儲存專案" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "End" });
    expect(screen.getByRole("menuitem", { name: "開啟舊專案…" })).toHaveFocus();

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.keyDown(trigger, { key: "ArrowUp" });
    expect(screen.getByRole("menuitem", { name: "開啟舊專案…" })).toHaveFocus();
  });

  it("closes on Escape and returns focus to the trigger", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    expect(screen.getByRole("menuitem", { name: "儲存專案" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
  });

  it("closes on outside click without stealing focus, and ignores clicks inside the menu", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.mouseDown(screen.getByRole("menu"));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByText("外部區域"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("runs the chosen item once, closes, and returns focus to the trigger", () => {
    const { trigger, onSave, onOpen } = setup();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "儲存專案" }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("does not run a disabled item", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    const disabled = screen.getByRole("menuitem", { name: "停用項目" });
    expect(disabled).toBeDisabled();
    fireEvent.click(disabled);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("closes on Tab so the menu never traps focus", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Tab" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("supports a controlled open state owned by the parent", () => {
    function Controlled() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <span data-testid="state">{String(open)}</span>
          <MenuButton
            label="更多"
            open={open}
            onOpenChange={setOpen}
            items={[{ id: "a", label: "甲", onSelect: vi.fn() }]}
          />
        </>
      );
    }
    render(<Controlled />);
    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    expect(screen.getByTestId("state")).toHaveTextContent("true");
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.getByTestId("state")).toHaveTextContent("false");
  });

  it("labels an icon-only trigger for assistive tech and as a tooltip", () => {
    render(<MenuButton label="設定" iconOnly items={[{ id: "a", label: "甲", onSelect: vi.fn() }]} />);
    const trigger = screen.getByRole("button", { name: "設定" });
    expect(trigger).toHaveAttribute("title", "設定");
  });
});
