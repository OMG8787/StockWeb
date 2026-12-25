import { describe, expect, it } from "vitest";
import { boxesOverlap, labelWidth, placeLabels } from "./rrgLabels";

const bounds = { x: 0, y: 0, w: 400, h: 400 };

describe("placeLabels", () => {
  it("單一點預設放右邊", () => {
    const l = placeLabels([{ name: "半導體", x: 200, y: 200 }], 12, bounds).get("半導體")!;
    expect(l).toMatchObject({ anchor: "start", x: 207, leader: false });
  });

  it("擠在一起的點：放得下的標籤彼此不重疊、不蓋住點、不出界", () => {
    const pts = Array.from({ length: 12 }, (_, i) => ({ name: `類股${i}`, x: 200 + (i % 4) * 4, y: 200 + Math.floor(i / 4) * 4 }));
    const placed = [...placeLabels(pts, 12, bounds).values()];
    expect(placed.length).toBeGreaterThan(4);
    placed.forEach((a, i) => {
      for (const b of placed.slice(i + 1)) expect(boxesOverlap(a.box, b.box)).toBe(false);
      for (const p of pts) expect(boxesOverlap(a.box, { x: p.x - 6, y: p.y - 6, w: 12, h: 12 })).toBe(false);
      expect(a.box.x).toBeGreaterThanOrEqual(0);
      expect(a.box.x + a.box.w).toBeLessThanOrEqual(400);
    });
  });

  it("靠右邊界時改放左邊；避開保留區", () => {
    expect(placeLabels([{ name: "金融保險", x: 395, y: 200 }], 12, bounds).get("金融保險")!.anchor).toBe("end");
    const reserved = [{ x: 200, y: 190, w: 100, h: 20 }];
    expect(placeLabels([{ name: "航運", x: 200, y: 200 }], 12, bounds, reserved).get("航運")!.anchor).not.toBe("start");
  });

  it("完全放不下就不標", () => {
    expect(placeLabels([{ name: "很長的類股名稱", x: 5, y: 5 }], 12, { x: 0, y: 0, w: 10, h: 10 }).size).toBe(0);
  });

  it("中文比英數寬", () => {
    expect(labelWidth("油電", 10)).toBe(20);
    expect(labelWidth("AB", 10)).toBe(12);
  });
});
