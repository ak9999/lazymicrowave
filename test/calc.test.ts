import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  MAX_SECONDS,
  adjustSeconds,
  airFryerCelsius,
  airFryerSeconds,
  formatTemperature,
  fromCelsius,
  isValidOvenCelsius,
  isValidOvenTemp,
  toCelsius,
  formatDuration,
  isValidSeconds,
  isValidWatts,
  powerRatio,
  toSeconds,
} from "../src/calc.ts";

describe("adjustSeconds", () => {
  it("cooks longer in a weaker microwave", () => {
    // 3:00 at 1100 W -> 180 * 1100 / 800 = 247.5 -> 248 s (4:08)
    assert.equal(adjustSeconds(180, 1100, 800), 248);
  });

  it("cooks shorter in a stronger microwave", () => {
    // 180 * 800 / 1100 = 130.9 -> 131 s
    assert.equal(adjustSeconds(180, 800, 1100), 131);
  });

  it("leaves the time alone when the wattages match", () => {
    assert.equal(adjustSeconds(95, 1000, 1000), 95);
  });

  it("rounds to the nearest second", () => {
    // 90 * 1000 / 700 = 128.57 -> 129
    assert.equal(adjustSeconds(90, 1000, 700), 129);
  });

  it("rounds exact halves up, without floating-point drift", () => {
    // 45 * 700 / 1000 = 31.5 exactly. Computing 45 * (700 / 1000) gives 31.499999999999996.
    assert.equal(adjustSeconds(45, 700, 1000), 32);
    // 15 * 1100 / 1000 = 16.5 exactly
    assert.equal(adjustSeconds(15, 1100, 1000), 17);
  });

  it("never returns less than one second", () => {
    // 1 * 1000 / 3000 = 0.33 would round to 0
    assert.equal(adjustSeconds(1, 1000, 3000), 1);
  });

  it("rejects invalid input", () => {
    assert.throws(() => adjustSeconds(0, 1000, 1000), RangeError);
    assert.throws(() => adjustSeconds(-5, 1000, 1000), RangeError);
    assert.throws(() => adjustSeconds(1.5, 1000, 1000), RangeError);
    assert.throws(() => adjustSeconds(MAX_SECONDS + 1, 1000, 1000), RangeError);
    assert.throws(() => adjustSeconds(60, 0, 1000), RangeError);
    assert.throws(() => adjustSeconds(60, 1000, 0), RangeError);
    assert.throws(() => adjustSeconds(60, 1000, Number.NaN), RangeError);
    assert.throws(() => adjustSeconds(60, Number.POSITIVE_INFINITY, 1000), RangeError);
  });
});

describe("powerRatio", () => {
  it("is package watts divided by your watts", () => {
    assert.equal(powerRatio(1200, 600), 2);
    assert.equal(powerRatio(600, 1200), 0.5);
  });

  it("rejects out-of-range wattage", () => {
    assert.throws(() => powerRatio(99, 1000), RangeError);
    assert.throws(() => powerRatio(1000, 3001), RangeError);
  });
});

describe("formatDuration", () => {
  it("formats minutes and zero-padded seconds", () => {
    assert.equal(formatDuration(0), "0:00");
    assert.equal(formatDuration(5), "0:05");
    assert.equal(formatDuration(59), "0:59");
    assert.equal(formatDuration(60), "1:00");
    assert.equal(formatDuration(248), "4:08");
    assert.equal(formatDuration(3599), "59:59");
  });

  it("does not cap minutes", () => {
    assert.equal(formatDuration(6000), "100:00");
  });

  it("rejects negative and fractional values", () => {
    assert.throws(() => formatDuration(-1), RangeError);
    assert.throws(() => formatDuration(1.5), RangeError);
    assert.throws(() => formatDuration(Number.NaN), RangeError);
  });
});

describe("toSeconds", () => {
  it("combines minutes and seconds", () => {
    assert.equal(toSeconds(3, 30), 210);
    assert.equal(toSeconds(0, 45), 45);
  });
});

describe("validators", () => {
  it("accepts integer wattages in range only", () => {
    assert.equal(isValidWatts(1000), true);
    assert.equal(isValidWatts(100), true);
    assert.equal(isValidWatts(3000), true);
    assert.equal(isValidWatts(99), false);
    assert.equal(isValidWatts(3001), false);
    assert.equal(isValidWatts(1000.5), false);
    assert.equal(isValidWatts("1000"), false);
    assert.equal(isValidWatts(null), false);
  });

  it("accepts 1 second up to 99:59", () => {
    assert.equal(isValidSeconds(1), true);
    assert.equal(isValidSeconds(MAX_SECONDS), true);
    assert.equal(isValidSeconds(0), false);
    assert.equal(isValidSeconds(MAX_SECONDS + 1), false);
    assert.equal(isValidSeconds(Number.NaN), false);
  });
});

describe("temperature conversion", () => {
  it("converts between °C and °F", () => {
    assert.equal(toCelsius(212, "F"), 100);
    assert.equal(toCelsius(200, "C"), 200);
    assert.equal(fromCelsius(100, "F"), 212);
    assert.equal(fromCelsius(200, "C"), 200);
  });

  it("round-trips a °F value through °C", () => {
    for (const f of [325, 350, 375, 400, 425]) {
      assert.equal(Math.round(fromCelsius(toCelsius(f, "F"), "F")), f);
    }
  });

  it("formats in either unit, rounded to the step", () => {
    assert.equal(formatTemperature(toCelsius(400, "F"), "F"), "400°F");
    assert.equal(formatTemperature(toCelsius(400, "F"), "C"), "204°C");
    assert.equal(formatTemperature(186.1, "C", 5), "185°C");
  });
});

describe("oven temperature validation", () => {
  it("accepts whole degrees within each unit's range", () => {
    assert.equal(isValidOvenTemp(200, "C"), true);
    assert.equal(isValidOvenTemp(400, "F"), true);
    assert.equal(isValidOvenTemp(400, "C"), false);
    assert.equal(isValidOvenTemp(150, "F"), false);
    assert.equal(isValidOvenTemp(200.5, "C"), false);
    assert.equal(isValidOvenTemp("200", "C"), false);
  });

  it("accepts the °F range when converted to °C", () => {
    assert.equal(isValidOvenCelsius(toCelsius(200, "F")), true);
    assert.equal(isValidOvenCelsius(toCelsius(500, "F")), true);
    assert.equal(isValidOvenCelsius(300), false);
    assert.equal(isValidOvenCelsius(Number.NaN), false);
  });
});

describe("airFryerCelsius", () => {
  it("is 25 °F cooler than the oven", () => {
    assert.equal(formatTemperature(airFryerCelsius(toCelsius(400, "F")), "F", 5), "375°F");
    assert.equal(formatTemperature(airFryerCelsius(toCelsius(350, "F")), "F", 5), "325°F");
  });

  it("gives the same answer whichever unit it is shown in", () => {
    // 200 °C -> 186.1 °C, shown as 185 °C or 365 °F (186.1 °C is 367 °F).
    assert.equal(formatTemperature(airFryerCelsius(200), "C", 5), "185°C");
    assert.equal(formatTemperature(airFryerCelsius(200), "F", 5), "365°F");
  });

  it("rejects temperatures outside the oven range", () => {
    assert.throws(() => airFryerCelsius(500), RangeError);
  });
});

describe("airFryerSeconds", () => {
  it("is 20% shorter than the oven, to the nearest 30 seconds", () => {
    assert.equal(airFryerSeconds(15 * 60), 12 * 60);
    assert.equal(airFryerSeconds(13 * 60), 10 * 60 + 30); // 10:24 -> 10:30
    assert.equal(airFryerSeconds(25 * 60), 20 * 60);
  });

  it("rounds to the second under a minute, and never reaches zero", () => {
    assert.equal(airFryerSeconds(45), 36);
    assert.equal(airFryerSeconds(1), 1);
  });

  it("rejects invalid times", () => {
    assert.throws(() => airFryerSeconds(0), RangeError);
    assert.throws(() => airFryerSeconds(1.5), RangeError);
  });
});
