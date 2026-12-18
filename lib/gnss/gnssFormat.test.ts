import { describe, expect, it } from "vitest";
import { errorReportCsv } from "./errorReportCsv";
import { describeGnssEvent, normaliseScheduleTimes, toCsv, toDayRange, toMarkerStatus } from "./gnssFormat";

describe("toMarkerStatus", () => {
  const now = new Date("2026-12-18T12:00:00Z");

  it("is green for a recent RTK Fixed reading and amber for a recent unfixed one", () => {
    expect(toMarkerStatus({ takenAt: "2026-12-18T07:00:00Z", rtkFixed: true }, now)).toBe("rtk_fixed");
    expect(toMarkerStatus({ takenAt: "2026-12-18T07:00:00Z", rtkFixed: false }, now)).toBe("not_fixed");
  });

  it("is grey once the reading is more than 24 hours old", () => {
    expect(toMarkerStatus({ takenAt: "2026-12-17T11:59:00Z", rtkFixed: true }, now)).toBe("stale");
  });
});

describe("toDayRange", () => {
  it("covers whole local days, `to` exclusive", () => {
    const range = toDayRange("2026-12-01", "2026-12-02");
    expect(new Date(range.to!).getTime() - new Date(range.from!).getTime()).toBe(2 * 86_400_000);
    expect(new Date(range.from!).getHours()).toBe(0);
  });

  it("leaves out an empty end", () => {
    expect(toDayRange("", "")).toEqual({});
  });
});

describe("normaliseScheduleTimes", () => {
  it("drops blanks and duplicates and sorts", () => {
    expect(normaliseScheduleTimes(["15:00", "", "07:00", "15:00"])).toEqual(["07:00", "15:00"]);
  });
});

describe("describeGnssEvent", () => {
  it("names the fix of an RTK error and the slot of an LTE error", () => {
    expect(describeGnssEvent({ type: "rtk_error", details: { fixQuality: 5 }, scheduledSlot: null })).toBe("Reading was RTK Float, not RTK Fixed");
    expect(describeGnssEvent({ type: "lte_error", details: {}, scheduledSlot: "07:00:00" })).toBe("No reading for the 07:00 schedule");
  });
});

describe("CSV", () => {
  it("quotes commas and quotes, and defuses formulas", () => {
    expect(toCsv([["a,b", 'say "hi"', "=SUM(A1)", -3]])).toBe('"a,b","say ""hi""","\'=SUM(A1)",-3');
  });

  it("writes one row per machine", () => {
    const csv = errorReportCsv(
      [{ machineId: "m1", machineLabel: "EX-01", rtkErrors: 2, lteErrors: 1, lastErrorAt: "2026-12-10T05:00:00.000Z" }],
      { fromDay: "2026-12-01", toDay: "2026-12-18" },
    );
    expect(csv.split("\r\n")[1]).toBe("EX-01,m1,2,1,3,2026-12-10T05:00:00.000Z,2026-12-01,2026-12-18");
  });
});
