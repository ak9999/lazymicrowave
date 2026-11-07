// Pure conversion logic. No DOM, no storage, so it is easy to test.
//
// Microwave energy delivered is roughly power x time, so to deliver the same
// energy at a different wattage, time scales by (package watts / your watts).
// Air fryers work differently; see the air fryer section below.

/** Plausible wattage range. Real ovens are roughly 500-2200 W; this is deliberately wider. */
export const MIN_WATTS = 100;
export const MAX_WATTS = 3000;

/** Longest package time we accept: 99:59. */
export const MAX_SECONDS = 99 * 60 + 59;

/**
 * Type guard: true if `value` is an integer wattage within MIN_WATTS..MAX_WATTS.
 * Takes `unknown` because callers pass untrusted input (parsed localStorage JSON, form values).
 */
export function isValidWatts(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_WATTS && value <= MAX_WATTS;
}

/** Type guard: true if `value` is an integer number of seconds from 1 to MAX_SECONDS. */
export function isValidSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_SECONDS;
}

/** Combines minutes and seconds into total seconds. 4 minutes 8 seconds -> 248. */
export function toSeconds(minutes: number, seconds: number): number {
  return minutes * 60 + seconds;
}

/** Above 1 means cook longer than the package says; below 1 means shorter. */
export function powerRatio(packageWatts: number, myWatts: number): number {
  assertWatts(packageWatts, "packageWatts");
  assertWatts(myWatts, "myWatts");
  return packageWatts / myWatts;
}

/** The package time converted for your microwave, in whole seconds (never less than 1). */
export function adjustSeconds(packageSeconds: number, packageWatts: number, myWatts: number): number {
  if (!isValidSeconds(packageSeconds)) {
    throw new RangeError(`packageSeconds must be an integer from 1 to ${MAX_SECONDS}, got ${packageSeconds}`);
  }
  assertWatts(packageWatts, "packageWatts");
  assertWatts(myWatts, "myWatts");
  // Multiply first, then divide once. (45 * 700) / 1000 is exactly 31.5, but
  // 45 * (700 / 1000) is 31.499999999999996 and would round the wrong way.
  return Math.max(1, Math.round((packageSeconds * packageWatts) / myWatts));
}

/** 248 -> "4:08". Minutes are not capped, so 6000 -> "100:00". */
export function formatDuration(totalSeconds: number): string {
  if (!Number.isInteger(totalSeconds) || totalSeconds < 0) {
    throw new RangeError(`totalSeconds must be a non-negative integer, got ${totalSeconds}`);
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

// ---------- Air fryer ----------
//
// An air fryer is a small fan oven: a thermostat holds the air at the set temperature,
// so its wattage barely changes the cook time. What does need converting is oven
// instructions, which many packages only give. The usual rule of thumb is to cook about
// 25 °F (about 14 °C) cooler and about 20% shorter, then check early. UK guides often say
// 20 °C cooler; we use the gentler figure in both units so switching unit never changes
// the answer, and so the food is less likely to come out undercooked.

export type TemperatureUnit = "C" | "F";

/** Oven temperatures we accept, per unit. 200–500 °F is about 93–260 °C, inside the °C range. */
export const OVEN_RANGE: Readonly<Record<TemperatureUnit, { min: number; max: number }>> = {
  C: { min: 90, max: 260 },
  F: { min: 200, max: 500 },
};

/** How much cooler to run the air fryer than the oven, in °C (25 °F). */
export const AIR_FRYER_TEMP_DROP_C = (25 * 5) / 9;

/** Air fryer time as a fraction of the oven time. */
export const AIR_FRYER_TIME_FACTOR = 0.8;

/** Type guard: true if `value` is "C" or "F". */
export function isTemperatureUnit(value: unknown): value is TemperatureUnit {
  return value === "C" || value === "F";
}

/** Converts a temperature in `unit` to °C. */
export function toCelsius(value: number, unit: TemperatureUnit): number {
  return unit === "C" ? value : ((value - 32) * 5) / 9;
}

/** Converts a temperature in °C to `unit`. */
export function fromCelsius(celsius: number, unit: TemperatureUnit): number {
  return unit === "C" ? celsius : (celsius * 9) / 5 + 32;
}

/** Type guard: true if `value` is a whole-degree oven temperature within OVEN_RANGE for `unit`. */
export function isValidOvenTemp(value: unknown, unit: TemperatureUnit): value is number {
  const { min, max } = OVEN_RANGE[unit];
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

/**
 * Type guard for a stored oven temperature in °C. Not necessarily whole: 400 °F is 204.4 °C.
 * Allows a hair of float error at the ends of the range.
 */
export function isValidOvenCelsius(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= OVEN_RANGE.C.min - 1e-9 &&
    value <= OVEN_RANGE.C.max + 1e-9
  );
}

/** The air fryer temperature for an oven temperature, both in °C (unrounded). */
export function airFryerCelsius(ovenCelsius: number): number {
  if (!isValidOvenCelsius(ovenCelsius)) {
    throw new RangeError(`ovenCelsius must be from ${OVEN_RANGE.C.min} to ${OVEN_RANGE.C.max}, got ${ovenCelsius}`);
  }
  return ovenCelsius - AIR_FRYER_TEMP_DROP_C;
}

/**
 * The air fryer time for an oven time, in seconds. Rounded to the nearest 30 seconds,
 * since oven times are whole minutes and 10:24 would suggest false precision. Under a
 * minute it rounds to the second instead (never below 1).
 */
export function airFryerSeconds(ovenSeconds: number): number {
  if (!isValidSeconds(ovenSeconds)) {
    throw new RangeError(`ovenSeconds must be an integer from 1 to ${MAX_SECONDS}, got ${ovenSeconds}`);
  }
  const raw = ovenSeconds * AIR_FRYER_TIME_FACTOR;
  return raw < 60 ? Math.max(1, Math.round(raw)) : Math.round(raw / 30) * 30;
}

/**
 * A °C temperature shown in `unit`, rounded to a multiple of `step` (1 for whole degrees,
 * 5 to match the steps on an air fryer dial). 204.4 °C, "F", 1 -> "400°F".
 */
export function formatTemperature(celsius: number, unit: TemperatureUnit, step = 1): string {
  return `${Math.round(fromCelsius(celsius, unit) / step) * step}°${unit}`;
}

/** Throws a RangeError naming `label` if `value` is not a valid wattage. */
function assertWatts(value: number, label: string): void {
  if (!isValidWatts(value)) {
    throw new RangeError(`${label} must be an integer from ${MIN_WATTS} to ${MAX_WATTS}, got ${value}`);
  }
}
