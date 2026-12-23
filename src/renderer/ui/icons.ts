import { createElement, forwardRef } from "react";
import type { LucideIcon, LucideProps } from "lucide-react";
import {
  ArrowDown,
  ArrowLeftRight,
  Ban,
  CheckCheck,
  LocateFixed,
  Move,
  Repeat,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clapperboard,
  Copy,
  Download,
  Ellipsis,
  ExternalLink,
  Film,
  FolderOpen,
  GripVertical,
  Image,
  ImagePlus,
  Info,
  Maximize2,
  Music,
  PanelRight,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Scissors,
  Settings,
  SkipBack,
  SkipForward,
  Sparkles,
  Subtitles,
  Trash2,
  TriangleAlert,
  Type,
  Upload,
  Volume2,
  VolumeX,
  WandSparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

/** App icon defaults: 16px UI size, 1.5 stroke. Toolbars pass size={ICON_SIZE_TOOLBAR}. */
const ICON_SIZE = 16;
const ICON_STROKE = 1.5;

function withDefaults(Icon: LucideIcon, displayName: string): LucideIcon {
  const Wrapped = forwardRef<SVGSVGElement, LucideProps>((props, ref) =>
    createElement(Icon, { size: ICON_SIZE, strokeWidth: ICON_STROKE, "aria-hidden": true, ...props, ref }),
  );
  Wrapped.displayName = displayName;
  return Wrapped as unknown as LucideIcon;
}

export type { LucideIcon };

export const IconArrowDown = withDefaults(ArrowDown, "IconArrowDown");
export const IconArrowLeft = withDefaults(ArrowLeft, "IconArrowLeft");
export const IconArrowRight = withDefaults(ArrowRight, "IconArrowRight");
export const IconArrowUp = withDefaults(ArrowUp, "IconArrowUp");
export const IconCheck = withDefaults(Check, "IconCheck");
export const IconChevronLeft = withDefaults(ChevronLeft, "IconChevronLeft");
export const IconChevronRight = withDefaults(ChevronRight, "IconChevronRight");
export const IconCircleAlert = withDefaults(CircleAlert, "IconCircleAlert");
export const IconCircleCheck = withDefaults(CircleCheck, "IconCircleCheck");
export const IconClapperboard = withDefaults(Clapperboard, "IconClapperboard");
export const IconClose = withDefaults(X, "IconClose");
export const IconCopy = withDefaults(Copy, "IconCopy");
export const IconDownload = withDefaults(Download, "IconDownload");
export const IconEllipsis = withDefaults(Ellipsis, "IconEllipsis");
export const IconExternalLink = withDefaults(ExternalLink, "IconExternalLink");
export const IconFilm = withDefaults(Film, "IconFilm");
export const IconFolderOpen = withDefaults(FolderOpen, "IconFolderOpen");
export const IconGrip = withDefaults(GripVertical, "IconGrip");
export const IconImage = withDefaults(Image, "IconImage");
export const IconInfo = withDefaults(Info, "IconInfo");
export const IconMusic = withDefaults(Music, "IconMusic");
export const IconPause = withDefaults(Pause, "IconPause");
export const IconPlay = withDefaults(Play, "IconPlay");
export const IconPlus = withDefaults(Plus, "IconPlus");
export const IconRefresh = withDefaults(RefreshCw, "IconRefresh");
export const IconSave = withDefaults(Save, "IconSave");
export const IconScissors = withDefaults(Scissors, "IconScissors");
export const IconSettings = withDefaults(Settings, "IconSettings");
export const IconSkipBack = withDefaults(SkipBack, "IconSkipBack");
export const IconSkipForward = withDefaults(SkipForward, "IconSkipForward");
export const IconSparkles = withDefaults(Sparkles, "IconSparkles");
export const IconSubtitles = withDefaults(Subtitles, "IconSubtitles");
export const IconTrash = withDefaults(Trash2, "IconTrash");
export const IconType = withDefaults(Type, "IconType");
export const IconUpload = withDefaults(Upload, "IconUpload");
export const IconVolume = withDefaults(Volume2, "IconVolume");
export const IconVolumeOff = withDefaults(VolumeX, "IconVolumeOff");
export const IconWand = withDefaults(WandSparkles, "IconWand");
export const IconWarning = withDefaults(TriangleAlert, "IconWarning");
export const IconZoomIn = withDefaults(ZoomIn, "IconZoomIn");
export const IconZoomOut = withDefaults(ZoomOut, "IconZoomOut");
export const IconArrowLeftRight = withDefaults(ArrowLeftRight, "IconArrowLeftRight");
export const IconBan = withDefaults(Ban, "IconBan");
export const IconCheckCheck = withDefaults(CheckCheck, "IconCheckCheck");
export const IconLocateFixed = withDefaults(LocateFixed, "IconLocateFixed");
export const IconMove = withDefaults(Move, "IconMove");
export const IconRepeat = withDefaults(Repeat, "IconRepeat");
export const IconImagePlus = withDefaults(ImagePlus, "IconImagePlus");
export const IconMaximize = withDefaults(Maximize2, "IconMaximize");
export const IconPanelRight = withDefaults(PanelRight, "IconPanelRight");
