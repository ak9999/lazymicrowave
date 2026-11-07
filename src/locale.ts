// Picks a default temperature unit from where the device is, without asking for location.
//
// The device's time zone is the best signal the browser gives without a permission
// prompt: someone in London with an en-US browser still gets °C. The language's region
// is only a fallback, for when the time zone is missing or not tied to a place (UTC).

import type { TemperatureUnit } from "./calc.ts";

/** Countries and territories that use °F day to day: the US and its territories, plus a few others. */
const FAHRENHEIT_REGIONS = new Set([
  "US", "PR", "GU", "VI", "AS", "MP", "UM", // United States and territories
  "LR", "BS", "BZ", "KY", "PW", "FM", "MH", // Liberia, Bahamas, Belize, Cayman Islands, Palau, Micronesia, Marshall Islands
]);

/** IANA time zones in FAHRENHEIT_REGIONS, including older names some browsers still report. */
const FAHRENHEIT_ZONES = new Set([
  // United States
  "America/New_York", "America/Detroit", "America/Chicago", "America/Denver", "America/Phoenix",
  "America/Los_Angeles", "America/Anchorage", "America/Juneau", "America/Sitka", "America/Metlakatla",
  "America/Yakutat", "America/Nome", "America/Adak", "America/Boise", "America/Menominee",
  "America/Indianapolis", "America/Fort_Wayne", "America/Louisville", "America/Knox_IN", "America/Shiprock",
  "America/Atka", "Navajo", "Pacific/Honolulu", "Pacific/Johnston",
  // US territories
  "America/Puerto_Rico", "America/St_Thomas", "America/Virgin", "Pacific/Guam", "Pacific/Saipan",
  "Pacific/Pago_Pago", "Pacific/Samoa", "Pacific/Midway", "Pacific/Wake",
  // Other °F countries
  "Africa/Monrovia", "America/Nassau", "America/Belize", "America/Cayman", "Pacific/Palau",
  "Pacific/Chuuk", "Pacific/Truk", "Pacific/Yap", "Pacific/Pohnpei", "Pacific/Ponape", "Pacific/Kosrae",
  "Pacific/Majuro", "Pacific/Kwajalein", "Kwajalein",
]);

/** Prefixes covering whole groups of US zones (America/Indiana/Knox, US/Eastern, ...). */
const FAHRENHEIT_ZONE_PREFIXES = ["America/Indiana/", "America/Kentucky/", "America/North_Dakota/", "US/"];

/** True for zones like "UTC" or "Etc/GMT+5" that say nothing about where the device is. */
function isPlacelessZone(timeZone: string): boolean {
  return /^(Etc\/|UTC$|UCT$|GMT|Universal$|Zulu$|Greenwich$)/.test(timeZone);
}

/**
 * The temperature unit people near this device are used to.
 *
 * @param timeZone IANA time zone, e.g. from `Intl.DateTimeFormat().resolvedOptions().timeZone`.
 * @param language BCP 47 language tag, e.g. `navigator.language`. "en" alone counts as US English.
 */
export function defaultTemperatureUnit(timeZone: string | undefined, language: string | undefined): TemperatureUnit {
  if (timeZone && !isPlacelessZone(timeZone)) {
    const fahrenheit =
      FAHRENHEIT_ZONES.has(timeZone) || FAHRENHEIT_ZONE_PREFIXES.some((prefix) => timeZone.startsWith(prefix));
    return fahrenheit ? "F" : "C";
  }
  if (language) {
    try {
      const region = new Intl.Locale(language).maximize().region;
      if (region !== undefined) return FAHRENHEIT_REGIONS.has(region) ? "F" : "C";
    } catch {
      // not a valid language tag: fall through
    }
  }
  return "C";
}
