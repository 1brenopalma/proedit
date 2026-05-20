export interface Word {
  start: number;
  end: number;
  text: string;
  filler: boolean;
}

export interface Caption {
  start: number;
  end: number;
  text: string;
  words: Word[];
  cx: number;
  cy: number;
}

export interface Segment {
  id: string;
  src_start: number;
  src_end: number;
  enabled: boolean;
  label: string;
  zoom_cx?: number | null;
  zoom_cy?: number | null;
}

export interface ZoomKeyframe {
  t: number;
  scale: number;
  cx: number;
  cy: number;
}

export type ZoomMode = "off" | "alt_pop" | "push_in" | "pull_out";
export type CaptionMode = "lines" | "words";

export interface CaptionStyle {
  font_family: string;
  font_size: number;
  bold: boolean;
  italic: boolean;
  color: string;
  outline_color: string;
  outline_width: number;
  shadow_color: string;
  shadow_offset: number;
  bg_color: string;
  bg_alpha: number;
  letter_spacing: number;
  cx: number;
  cy: number;
}

export interface Overlay {
  id: string;
  type: "image";
  src_path: string;
  src_start: number;
  src_end: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
  opacity: number;
}

export interface ExportOptions {
  aspect: "16:9" | "9:16" | "1:1" | "source";
  resolution: number;
  fps: number;
  burn_subs: boolean;
  sub_style: "tiktok" | "classic" | "minimal";
  crf: number;
  preset: string;
}

export interface Project {
  id: string;
  name: string;
  source_path: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  has_audio: boolean;
  status: "new" | "analyzing" | "ready" | "rendering" | "error";
  progress: number;
  progress_label: string;
  error?: string | null;
  segments: Segment[];
  captions: Caption[];
  zoom_keyframes: ZoomKeyframe[];
  zoom_mode: ZoomMode;
  zoom_amount: number;
  face_track: { t: number; cx: number; cy: number; w: number; h: number }[];
  overlays: Overlay[];
  caption_mode: CaptionMode;
  caption_max_chars: number;
  caption_style: CaptionStyle;
  pause_threshold_ms: number;
  padding_ms: number;
  silence_db: number;
  min_speech_ms: number;
  filler_words: string[];
  export: ExportOptions;
  last_export_path?: string | null;
}

export interface ProgressEvent {
  type: "progress" | "done" | "error" | "state";
  label?: string;
  fraction?: number;
  message?: string;
  export?: string;
  project?: Project;
}
