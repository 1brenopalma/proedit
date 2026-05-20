import type { Project, Segment } from "../types";

/**
 * Mirror of backend `pipeline/zoom.py`. Both produce identical (scale, cx, cy)
 * for any source-time t, so the preview and the export agree pixel-for-pixel.
 */

function faceCenter(track: { t: number; cx: number; cy: number }[], t: number, maxGap = 1.5) {
  if (!track.length) return null;
  let bestI = 0;
  let bestD = Math.abs(track[0].t - t);
  for (let i = 1; i < track.length; i++) {
    const d = Math.abs(track[i].t - t);
    if (d < bestD) { bestD = d; bestI = i; }
  }
  if (bestD > maxGap) return null;
  return { cx: track[bestI].cx, cy: track[bestI].cy };
}

export function segmentZoomCenter(seg: Segment, faceTrack: Project["face_track"]): { cx: number; cy: number } {
  if (seg.zoom_cx != null && seg.zoom_cy != null) return { cx: seg.zoom_cx, cy: seg.zoom_cy };
  const f = faceCenter(faceTrack, (seg.src_start + seg.src_end) / 2);
  return f ? { cx: f.cx, cy: f.cy } : { cx: 0.5, cy: 0.5 };
}

function lengthFactor(dur: number) {
  return Math.max(0.35, Math.min(1.0, dur / 4.0));
}

function enabledIndex(project: Project, seg: Segment): number {
  let n = 0;
  for (const s of project.segments) {
    if (s.id === seg.id) return n;
    if (s.enabled) n++;
  }
  return n;
}

/** Returns [t_local, scale, cx, cy] keyframes for the segment's mode. */
export function segmentLocalKeyframes(project: Project, seg: Segment): [number, number, number, number][] {
  const { cx, cy } = segmentZoomCenter(seg, project.face_track);
  const dur = Math.max(0, seg.src_end - seg.src_start);
  if (dur <= 0) return [[0, 1, cx, cy]];
  const mode = project.zoom_mode;
  if (mode === "off") return [[0, 1, cx, cy], [dur, 1, cx, cy]];
  const delta = project.zoom_amount * lengthFactor(dur);
  if (mode === "push_in") return [[0, 1, cx, cy], [dur, 1 + delta, cx, cy]];
  if (mode === "pull_out") return [[0, 1 + delta, cx, cy], [dur, 1, cx, cy]];
  if (mode === "alt_pop") {
    const i = enabledIndex(project, seg);
    const s = (i % 2 === 1) ? (1 + project.zoom_amount) : 1;
    return [[0, s, cx, cy], [dur, s, cx, cy]];
  }
  return [[0, 1, cx, cy], [dur, 1, cx, cy]];
}

function smoothstep(r: number) {
  return 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, r)));
}

export function zoomAtSourceTime(project: Project, t: number): { scale: number; cx: number; cy: number } {
  let seg: Segment | null = null;
  for (const s of project.segments) {
    if (s.enabled && s.src_start <= t && t <= s.src_end) { seg = s; break; }
  }
  if (!seg) return { scale: 1, cx: 0.5, cy: 0.5 };
  const local = Math.max(0, Math.min(seg.src_end - seg.src_start, t - seg.src_start));
  const keys = segmentLocalKeyframes(project, seg);
  if (!keys.length) return { scale: 1, cx: 0.5, cy: 0.5 };
  if (local <= keys[0][0]) return { scale: keys[0][1], cx: keys[0][2], cy: keys[0][3] };
  if (local >= keys[keys.length - 1][0]) {
    const k = keys[keys.length - 1];
    return { scale: k[1], cx: k[2], cy: k[3] };
  }
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (local >= a[0] && local <= b[0]) {
      const r = smoothstep((local - a[0]) / Math.max(1e-6, b[0] - a[0]));
      return {
        scale: a[1] + r * (b[1] - a[1]),
        cx: a[2] + r * (b[2] - a[2]),
        cy: a[3] + r * (b[3] - a[3]),
      };
    }
  }
  const k = keys[keys.length - 1];
  return { scale: k[1], cx: k[2], cy: k[3] };
}

/** Find the enabled segment that contains the given source time. */
export function activeSegment(project: Project, t: number): Segment | null {
  for (const s of project.segments) {
    if (s.enabled && t >= s.src_start && t <= s.src_end) return s;
  }
  return null;
}
