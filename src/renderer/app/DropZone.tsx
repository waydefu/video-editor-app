import { useEffect, useRef, useState } from "react";
import { FileDown } from "lucide-react";
import { activeModal } from "../modal-focus";

const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

/** Files and folders can be dropped anywhere in the window. Shows where they will go while they are held over it. */
export function DropZone({ disabled, onDrop }: { disabled: boolean; onDrop(files: readonly File[]): void }) {
  const [over, setOver] = useState(false);
  const latest = useRef({ disabled, onDrop });
  latest.current = { disabled, onDrop };
  useEffect(() => {
    // Entering a child element fires another dragenter before the parent's dragleave, so count them.
    let depth = 0;
    const accepts = () => !latest.current.disabled && !activeModal();
    const enter = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth += 1;
      if (accepts()) setOver(true);
    };
    const hover = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      // Without this the window would try to open the file itself.
      event.preventDefault();
      event.dataTransfer!.dropEffect = accepts() ? "copy" : "none";
    };
    const leave = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setOver(false);
      const files = Array.from(event.dataTransfer!.files);
      if (files.length && accepts()) latest.current.onDrop(files);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", hover);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", hover);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);
  if (!over) return null;
  return (
    <div className="drop-zone" role="status">
      <FileDown size={40} strokeWidth={1.5} aria-hidden="true" />
      <strong>放開就加入</strong>
      <span>影片、照片和資料夾會加到影片最後；MP3 會變成配樂。</span>
    </div>
  );
}
