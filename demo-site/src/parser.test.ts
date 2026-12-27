import { describe, expect, it } from "vitest";
import { byTable, readEntry, stepsFromKm } from "./parser";
import { SAMPLES } from "./samples";

const records = (t: string) => readEntry(t).map((f) => f.record);

describe("readEntry", () => {
  it("reads the first sample", () => {
    expect(records(SAMPLES[0])).toEqual(["Woke at 06:20", "5,670 steps", "Food: eggs and toast", "Vitamin D taken", "₹400, groceries"]);
  });
  it("reads the second sample", () => {
    expect(records(SAMPLES[1])).toEqual(["In bed at 23:30", "Woke at 07:00", "1,000 ml of water", "25 minutes of exercise", "Lunch: dal and rice", "₹120, transport"]);
  });
  it("reads the third sample", () => {
    expect(records(SAMPLES[2])).toEqual([`${stepsFromKm(5).toLocaleString("en-IN")} steps`, "Call with Mum, 20 minutes", "Dinner: soup", "Magnesium taken", "In bed at 22:00"]);
  });
  it("matches the app's own step sum", () => {
    expect(stepsFromKm(4)).toBe(5670);
    expect(stepsFromKm(4, 160)).toBe(6024);
  });
  it("prefers a stated step count over a sum", () => {
    const [f] = readEntry("walked 8000 steps");
    expect(f.record).toBe("8,000 steps");
    expect(f.sum).toBeUndefined();
  });
  it("covers the exact words it used", () => {
    const text = "I walked 3 km today";
    const [f] = readEntry(text);
    expect(text.slice(f.start, f.end)).toBe("walked 3 km");
  });
  it.each(["", "   ", "Quiet day. Nothing much happened.", "🙂🙂", "<img src=x onerror=alert(1)>", "called it a day", "woke up at 45", "spent the afternoon reading", "walked 0 km"])("finds nothing in %j", (t) => expect(readEntry(t)).toEqual([]));
  it.each(["I didn't walk 4 km", "Didn’t take 5000 steps", "skipped yoga for 20 minutes", "I never called Riya"])("ignores what did not happen: %s", (t) => expect(readEntry(t)).toEqual([]));
  it("only ignores the clause that was negated", () => expect(records("Did not sleep well, walked 2 km")).toEqual([`${stepsFromKm(2).toLocaleString("en-IN")} steps`]));
  it("never returns overlapping matches", () => {
    const f = readEntry(SAMPLES.join(" ").repeat(3));
    f.slice(1).forEach((x, i) => expect(x.start).toBeGreaterThanOrEqual(f[i].end));
  });
  it("stays fast on very long text", () => {
    const t0 = performance.now();
    readEntry("had some very long day and spent 40 on a thing and ".repeat(400));
    expect(performance.now() - t0).toBeLessThan(500);
  });
  it("groups by table in a fixed order", () => expect(byTable(readEntry(SAMPLES[0])).map((t) => t.table)).toEqual(["Habits", "Log entries", "Medication logs", "Expenses"]));
});
