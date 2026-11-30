import { useEffect } from "react";
import type { useStudioState } from "./useStudioState";

type FromStudioState = ReturnType<typeof useStudioState>;

/** Keeps the active cue row scrolled into view unless the user scrolled manually. */
export function useCueListFollow(
  ctx: Pick<
    FromStudioState,
    | "activeOverlayCue"
    | "cueListRef"
    | "cueRowRefs"
    | "followResumeRevision"
    | "manualFollowTimerRef"
    | "manualFollowUntilRef"
    | "programmaticFollowUntilRef"
    | "setFollowResumeRevision"
  >,
) {
  const {
    activeOverlayCue,
    cueListRef,
    cueRowRefs,
    followResumeRevision,
    manualFollowTimerRef,
    manualFollowUntilRef,
    programmaticFollowUntilRef,
    setFollowResumeRevision,
  } = ctx;
  useEffect(() => {
    const list = cueListRef.current;
    if (!list) return;
    const markManual = () => {
      manualFollowUntilRef.current = Date.now() + 4_000;
      if (manualFollowTimerRef.current !== undefined) window.clearTimeout(manualFollowTimerRef.current);
      manualFollowTimerRef.current = window.setTimeout(
        () => setFollowResumeRevision((revision) => revision + 1),
        4_000,
      );
    };
    const onScroll = () => {
      if (Date.now() < programmaticFollowUntilRef.current) return;
      markManual();
    };
    const onManualScroll = () => markManual();
    list.addEventListener("scroll", onScroll, { passive: true });
    list.addEventListener("wheel", onManualScroll, { passive: true });
    list.addEventListener("pointerdown", onManualScroll, { passive: true });
    return () => {
      list.removeEventListener("scroll", onScroll);
      list.removeEventListener("wheel", onManualScroll);
      list.removeEventListener("pointerdown", onManualScroll);
      if (manualFollowTimerRef.current !== undefined) window.clearTimeout(manualFollowTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!activeOverlayCue) return;
    if (Date.now() < manualFollowUntilRef.current) return;
    const list = cueListRef.current;
    const row = cueRowRefs.current.get(activeOverlayCue.id);
    if (!list || !row) return;
    programmaticFollowUntilRef.current = Date.now() + 1_200;
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const relativeCenter =
      rowRect.height > 0
        ? list.scrollTop + rowRect.top - listRect.top + rowRect.height / 2
        : row.offsetTop + row.clientHeight / 2;
    const top = Math.max(0, relativeCenter - list.clientHeight * 0.45);
    if (typeof list.scrollTo === "function") list.scrollTo({ top, behavior: "smooth" });
    else list.scrollTop = top;
    console.info("[SUBTITLE] focus", {
      workspace: "project",
      cueId: activeOverlayCue.id,
      reason: followResumeRevision ? "manual-override-expired-or-active-change" : "active-change",
      top,
    });
  }, [activeOverlayCue?.id, followResumeRevision]);
}
