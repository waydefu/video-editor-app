import { useEffect, useState } from "react";
import type { MainStartCardLayer, MainStartCardOptions, SourceAsset } from "../../shared/domain";
import { mainStartCardLines } from "../../shared/main-start-card";
import { userErrorMessage } from "../user-error";
import { FrameAt } from "./FrameAt";
import { useProxyUrl, useThumbnailUrl } from "./media-urls";

/** Wait before drawing so typing does not start FFmpeg for every letter. */
const LAYER_DELAY_MS = 150;
const REMEMBERED_LAYERS = 20;
const layers = new Map<string, Promise<MainStartCardLayer>>();

export interface StartCardLayerState extends Partial<MainStartCardLayer> {
  error?: string;
}

/** The text of the card, drawn by the same FFmpeg and from the same file as the output. */
export function useStartCardLayer(card: MainStartCardOptions | undefined): StartCardLayerState {
  const [state, setState] = useState<StartCardLayerState>({});
  // Only what changes the text; the background and the shade are drawn here.
  const key = card && JSON.stringify([mainStartCardLines(card), card.lineGap1080p]);
  useEffect(() => {
    const draw = window.sourceApp?.previewMainStartCard;
    if (!card || !key || !draw) return;
    let active = true;
    const timer = window.setTimeout(() => {
      let layer = layers.get(key);
      if (!layer) {
        layer = draw(card);
        layers.set(key, layer);
        layer.catch(() => layers.delete(key));
        if (layers.size > REMEMBERED_LAYERS) layers.delete(layers.keys().next().value!);
      }
      // The previous picture stays until the new one is there.
      layer.then(
        (result) => active && setState(result),
        (reason: unknown) => active && setState({ error: userErrorMessage(reason) }),
      );
    }, LAYER_DELAY_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [key]);
  return state;
}

function Background({ asset, atMs }: { asset?: SourceAsset; atMs: number }) {
  const { url } = useProxyUrl(asset);
  const poster = useThumbnailUrl(url ? undefined : asset);
  if (url && asset?.kind === "VIDEO") return <FrameAt className="start-card__media" url={url} atMs={atMs} />;
  const picture = url ?? poster;
  return picture ? <img className="start-card__media" src={picture} alt="" /> : null;
}

/** The whole page as the output shows it: a source, the dark shade and the text. */
export function StartCardPicture({
  card,
  layer,
  background,
  backgroundMs,
}: {
  card: MainStartCardOptions;
  layer: StartCardLayerState;
  background?: SourceAsset;
  backgroundMs: number;
}) {
  const lines = mainStartCardLines(card);
  return (
    <div className="start-card">
      <Background key={background?.id} asset={background} atMs={backgroundMs} />
      <div className="start-card__shade" style={{ opacity: card.overlayOpacityPercent / 100 }} />
      {layer.url ? (
        <img className="start-card__text" src={layer.url} alt={lines.map((line) => line.text).join("、")} />
      ) : (
        <div className="start-card__lines">
          {lines.map((line) => (
            <p key={line.number}>{line.text}</p>
          ))}
        </div>
      )}
    </div>
  );
}
