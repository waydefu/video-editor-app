/** Scroll the grid card of an asset into view and flash it briefly (no-op when it is not rendered). */
export function locateAssetCard(assetId: string): boolean {
  const card = Array.from(document.querySelectorAll<HTMLElement>("[data-asset-id]")).find(
    (element) => element.dataset.assetId === assetId,
  );
  if (!card) return false;
  card.scrollIntoView?.({ block: "center", behavior: "smooth" });
  card.classList.add("is-located");
  window.setTimeout(() => card.classList.remove("is-located"), 1600);
  return true;
}
