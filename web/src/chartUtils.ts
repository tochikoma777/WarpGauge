import { formatMs } from "./format";
import type { HeatmapCell } from "./types";

export function clampText(text: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text;
  if (maxChars === 1) return "…";
  return `${text.slice(0, maxChars - 1)}…`;
}

export function estimateTextWidth(text: string, fontSize = 12): number {
  let units = 0;
  for (const char of text) {
    units += /[\u2e80-\u9fff\uff00-\uffef]/.test(char) ? 1 : 0.58;
  }
  return units * fontSize;
}

export function truncateTextToWidth(
  text: string,
  maxWidth: number,
  fontSize = 12,
): string {
  if (maxWidth <= fontSize) return "…";
  if (estimateTextWidth(text, fontSize) <= maxWidth) return text;
  let result = "";
  for (const char of text) {
    if (estimateTextWidth(`${result}${char}…`, fontSize) > maxWidth) break;
    result += char;
  }
  return `${result}…`;
}

export type PointLabelInput = {
  id: string;
  x: number;
  y: number;
  text: string;
};

export type PointLabelLayout = {
  id: string;
  text: string;
  fullText: string;
  x: number;
  y: number;
  anchor: "start" | "end";
};

export function layoutPointLabels(
  points: PointLabelInput[],
  bounds: { left: number; right: number; top: number; bottom: number },
  fontSize = 12,
): PointLabelLayout[] {
  const sorted = [...points].sort((a, b) => a.x - b.x);
  const placed: Array<{
    left: number;
    right: number;
    top: number;
    bottom: number;
  }> = [];
  const midY = (bounds.top + bounds.bottom) / 2;
  const results: PointLabelLayout[] = [];

  for (const point of sorted) {
    const preferBelow = point.y <= midY;
    const direction = preferBelow ? 1 : -1;
    const maxWidth = Math.max(36, bounds.right - bounds.left);
    let side: "right" | "left" = "right";
    let anchor: "start" | "end" = "start";
    let availableWidth = bounds.right - (point.x + 12);
    if (availableWidth < Math.min(estimateTextWidth(point.text, fontSize), 90)) {
      const leftWidth = point.x - 12 - bounds.left;
      const rightWidth = bounds.right - (point.x + 12);
      if (leftWidth > rightWidth) {
        side = "left";
        anchor = "end";
        availableWidth = leftWidth;
      } else {
        side = "right";
        anchor = "start";
        availableWidth = rightWidth;
      }
    }
    availableWidth = Math.max(24, Math.min(availableWidth, maxWidth));
    const displayText = truncateTextToWidth(point.text, availableWidth, fontSize);
    const textWidth = Math.min(availableWidth, estimateTextWidth(displayText, fontSize));
    const labelX = side === "right" ? point.x + 12 : point.x - 12;
    const boxLeft = anchor === "start" ? labelX : labelX - textWidth;
    const boxRight = anchor === "start" ? labelX + textWidth : labelX;

    let chosenY = point.y + direction * 16;
    for (let lane = 0; lane < 5; lane += 1) {
      const candidateY = point.y + direction * (16 + lane * (fontSize + 2));
      const box = {
        left: boxLeft - 2,
        right: boxRight + 2,
        top: candidateY - fontSize,
        bottom: candidateY + 3,
      };
      const clipped =
        box.top < bounds.top - 8 || box.bottom > bounds.bottom + 8;
      const collides = placed.some(
        (other) =>
          box.left < other.right &&
          box.right > other.left &&
          box.top < other.bottom &&
          box.bottom > other.top,
      );
      if (!clipped && !collides) {
        chosenY = candidateY;
        placed.push(box);
        break;
      }
    }
    results.push({
      id: point.id,
      text: displayText,
      fullText: point.text,
      x: labelX,
      y: chosenY,
      anchor,
    });
  }
  return results;
}

export function formatSessionLabel(session: string): string {
  const match = session.match(
    /(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/,
  );
  if (match) {
    return `${match[2]}-${match[3]} ${match[4]}:${match[5]}`;
  }
  return clampText(session, 14);
}

export function heatLevel(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio < 0.25) return 0;
  if (ratio < 0.5) return 1;
  if (ratio < 0.75) return 2;
  if (ratio < 0.9) return 3;
  return 4;
}

export function heatmapCellVisual(cell: HeatmapCell, max: number): {
  rectClass: string;
  textClass: string;
  main: string;
  second: string;
  fullReason: string;
} {
  const ratio =
    cell.median_ms === null || max <= 0
      ? 0
      : Math.min(1, cell.median_ms / max);
  if (cell.status === "failed") {
    return {
      rectClass: "heat-cell heat-failed",
      textClass: "cell-label cell-text-failed",
      main: "failed",
      second: clampText(cell.reason ?? "reason 未记录", 18),
      fullReason: cell.reason ?? "reason 未记录",
    };
  }
  if (cell.median_ms === null) {
    return {
      rectClass: "heat-cell heat-missing",
      textClass: "cell-label cell-text-missing",
      main: clampText(cell.status || "not_available", 14),
      second: clampText(cell.reason ?? "无中位延迟", 18),
      fullReason: cell.reason ?? "",
    };
  }
  const level = heatLevel(ratio);
  return {
    rectClass: `heat-cell heat-${level}`,
    textClass: `cell-label cell-text-${level}`,
    main: formatMs(cell.median_ms),
    second: `${cell.sample_count} samples`,
    fullReason: cell.reason ?? "",
  };
}

export function textColorClassForHeat(level: number): string {
  return `cell-text-${level}`;
}
