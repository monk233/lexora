import { describe, expect, it } from "vitest";

import { SKILL_OPTION_SIZE, skillBloomPoints } from "./SkillSwitch";

describe("skill quick-switch bloom geometry", () => {
  it("fans 2–8 options apart from the top-left emblem without overlaps or clipping", () => {
    for (let count = 2; count <= 8; count += 1) {
      const points = skillBloomPoints(count);
      expect(points).toHaveLength(count);
      for (const point of points) {
        expect(point.x).toBeGreaterThan(0);
        expect(point.y).toBeGreaterThan(0);
        expect(point.x + SKILL_OPTION_SIZE / 2).toBeLessThanOrEqual(360);
        // Must also fit a 360x240 scroll-mode panel.
        expect(point.y + SKILL_OPTION_SIZE / 2).toBeLessThanOrEqual(240);
      }
      for (let a = 0; a < points.length; a += 1) {
        for (let b = a + 1; b < points.length; b += 1) {
          const distance = Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y);
          expect(distance, `count=${count} pair ${a}/${b}`).toBeGreaterThanOrEqual(36);
        }
      }
    }
  });

  it("blooms larger skill sets into a bounded honeycomb tail", () => {
    const points = skillBloomPoints(20);
    expect(points).toHaveLength(20);
    for (const point of points) {
      expect(point.x + SKILL_OPTION_SIZE / 2).toBeLessThanOrEqual(360);
      expect(point.y + SKILL_OPTION_SIZE / 2).toBeLessThanOrEqual(240);
    }
    expect(new Set(points.map((point) => `${point.x},${point.y}`)).size).toBe(20);
  });
});
