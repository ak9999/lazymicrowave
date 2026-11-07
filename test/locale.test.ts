import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { defaultTemperatureUnit } from "../src/locale.ts";

describe("defaultTemperatureUnit", () => {
  it("uses °F in US time zones, including older names", () => {
    for (const zone of [
      "America/New_York",
      "America/Los_Angeles",
      "Pacific/Honolulu",
      "America/Indiana/Knox",
      "America/Indianapolis",
      "US/Eastern",
      "America/Puerto_Rico",
    ]) {
      assert.equal(defaultTemperatureUnit(zone, "en-GB"), "F", zone);
    }
  });

  it("uses °C elsewhere, even with a US English browser", () => {
    for (const zone of ["Europe/London", "America/Toronto", "America/Mexico_City", "Asia/Karachi", "Australia/Sydney"]) {
      assert.equal(defaultTemperatureUnit(zone, "en-US"), "C", zone);
    }
  });

  it("falls back to the language's region when the time zone says nothing", () => {
    assert.equal(defaultTemperatureUnit("UTC", "en-US"), "F");
    assert.equal(defaultTemperatureUnit("Etc/GMT+5", "en"), "F"); // plain "en" is US English
    assert.equal(defaultTemperatureUnit(undefined, "en-GB"), "C");
    assert.equal(defaultTemperatureUnit(undefined, "de"), "C");
  });

  it("defaults to °C when there is nothing to go on", () => {
    assert.equal(defaultTemperatureUnit(undefined, undefined), "C");
    assert.equal(defaultTemperatureUnit("UTC", "not a tag!"), "C");
  });
});
