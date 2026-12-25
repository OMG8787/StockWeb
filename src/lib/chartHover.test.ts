import { describe, expect, it } from "vitest";
import { nearestPoint, placeTooltip } from "./chartHover";

describe("nearestPoint", () => {
  const pts = [{ x: 0, y: 0 }, { x: 10, y: 50 }, { x: 20, y: 0 }];
  it("時間序列只看橫向距離", () => {
    expect(nearestPoint(pts, { x: 11, y: 0 }, "x")).toBe(1);
    expect(nearestPoint(pts, { x: -100, y: 0 }, "x")).toBe(0);
    expect(nearestPoint(pts, { x: 999, y: 0 }, "x")).toBe(2);
  });
  it("散點圖看直線距離，太遠回 -1", () => {
    expect(nearestPoint(pts, { x: 11, y: 5 }, "xy", 20)).toBe(2);
    expect(nearestPoint(pts, { x: 100, y: 100 }, "xy", 20)).toBe(-1);
  });
  it("沒有點回 -1", () => {
    expect(nearestPoint([], { x: 0, y: 0 }, "x")).toBe(-1);
  });
});

describe("placeTooltip", () => {
  const box = { h: 200, minX: 0, maxX: 300 };
  const tip = { w: 100, h: 60 };
  it("預設在游標右側、垂直置中", () => {
    expect(placeTooltip({ x: 50, y: 100 }, tip, box)).toEqual({ left: 62, top: 70 });
  });
  it("靠右邊界翻到左側，不超出圖表", () => {
    expect(placeTooltip({ x: 290, y: 195 }, tip, box)).toEqual({ left: 178, top: 140 });
    expect(placeTooltip({ x: 0, y: 0 }, tip, box).top).toBe(0);
  });
  it("左右都放不下時夾在範圍內", () => {
    const { left } = placeTooltip({ x: 60, y: 10 }, tip, { h: 200, minX: 0, maxX: 120 });
    expect(left).toBe(0);
  });
  it("圖比小框矮時放到圖上方", () => {
    expect(placeTooltip({ x: 50, y: 10 }, tip, { h: 32, minX: 0, maxX: 300 }).top).toBe(-64);
  });
});
