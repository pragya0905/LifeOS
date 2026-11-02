import { afterEach, describe, expect, it, vi } from "vitest";
import { today } from "../../common/localTime";
import { offsetMinutesForZone } from "./timezone";

afterEach(() => {
  vi.useRealTimers();
});

describe("offsetMinutesForZone", () => {
  it("returns the getTimezoneOffset sign convention (IST is -330)", () => {
    expect(offsetMinutesForZone("Asia/Kolkata", new Date("2026-06-01T00:00:00Z"))).toBe(-330);
  });

  it("returns 0 for UTC", () => {
    expect(offsetMinutesForZone("UTC", new Date("2026-06-01T00:00:00Z"))).toBe(0);
  });

  it("returns a positive value for zones west of UTC", () => {
    expect(offsetMinutesForZone("America/New_York", new Date("2026-06-01T00:00:00Z"))).toBe(240);
  });

  it("follows daylight saving for Sydney (AEST +10 in June, AEDT +11 in January)", () => {
    expect(offsetMinutesForZone("Australia/Sydney", new Date("2026-06-01T00:00:00Z"))).toBe(-600);
    expect(offsetMinutesForZone("Australia/Sydney", new Date("2026-01-15T00:00:00Z"))).toBe(-660);
  });

  it("gives the Indian calendar day at a time when UTC is still the previous day", () => {
    const at = new Date("2026-03-10T20:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(at);
    expect(today()).toBe("2026-03-10");
    expect(today(offsetMinutesForZone("Asia/Kolkata", at))).toBe("2026-03-11");
  });

  it("throws for an unknown zone so the caller can fall back", () => {
    expect(() => offsetMinutesForZone("Not/AZone", new Date())).toThrow(RangeError);
  });
});
