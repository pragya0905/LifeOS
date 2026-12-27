import { describe, expect, it } from "vitest";
import { clashesAt, DAY, FREE, hm, listNames, suggestedStart, TASK, timesOf } from "./schedule";

describe("the sample day", () => {
  it("starts the passport task on top of the report", () => expect(clashesAt(TASK.startMin).map((b) => b.id)).toEqual(["report"]));
  it("suggests a start with no clash", () => {
    expect(hm(suggestedStart())).toBe("17:00");
    expect(clashesAt(suggestedStart())).toEqual([]);
  });
  it("names every clash", () => expect(clashesAt(18 * 60 + 30).map((b) => b.id)).toEqual(["walk", "dinner", "mum"]));
  it("finds the free gaps", () => expect(FREE.map((g) => `${hm(g.startMin)}-${hm(g.endMin)}`)).toEqual(["11:15-13:00", "13:30-15:00", "17:00-18:15"]));
  it("shows when a block ends, unless it runs past midnight", () => {
    expect(timesOf(DAY.find((b) => b.id === "report")!)).toBe("15:00–17:00");
    expect(timesOf(DAY.find((b) => b.id === "sleep-pm")!)).toBe("23:00");
  });
  it("joins names", () => {
    expect(listNames(["A"])).toBe("A");
    expect(listNames(["A", "B", "C"])).toBe("A, B and C");
  });
});
