// Persistence layer: the chosen appliance, your microwave's wattage, saved packages for
// each appliance, and display preferences.
//
// Data goes in the browser's localStorage (per device, per browser, per site).
// The store takes the storage object as an argument, so tests can pass an in-memory
// one, and the app keeps working (just without persistence) if localStorage is blocked.

import {
  isTemperatureUnit,
  isValidOvenCelsius,
  isValidSeconds,
  isValidWatts,
  type TemperatureUnit,
} from "./calc.ts";

export interface SavedPackage {
  id: string;
  name: string;
  /** Wattage the package instructions assume. */
  watts: number;
  /** Cook time printed on the package, in seconds. */
  seconds: number;
  /** Epoch milliseconds of the last save. */
  updatedAt: number;
}

export interface PackageInput {
  /** Pass the id of an existing package to update it; omit to create a new one. */
  id?: string;
  name: string;
  watts: number;
  seconds: number;
}

/** A package saved in air fryer mode. It records the package's oven instructions. */
export interface AirFryerPackage {
  id: string;
  name: string;
  /** Oven temperature printed on the package, in °C. Not always whole: 400 °F is 204.4 °C. */
  ovenCelsius: number;
  /** Oven time printed on the package, in seconds. */
  seconds: number;
  /** Epoch milliseconds of the last save. */
  updatedAt: number;
}

export interface AirFryerPackageInput {
  /** Pass the id of an existing package to update it; omit to create a new one. */
  id?: string;
  name: string;
  ovenCelsius: number;
  seconds: number;
}

/** The slice of the Web Storage API we use. `window.localStorage` satisfies it. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type ThemePreference = "auto" | "light" | "dark";

/** The two appliances this app converts cook times for. */
export type Appliance = "microwave" | "airfryer";

/** Type guard: true if `value` is microwave or airfryer. */
export function isAppliance(value: unknown): value is Appliance {
  return value === "microwave" || value === "airfryer";
}

/** Type guard: true if `value` is one of the three theme choices. */
export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "auto" || value === "light" || value === "dark";
}

export interface Store {
  /**
   * False if storage is unavailable or a write failed. The app still works, but
   * anything entered is lost when the page closes.
   */
  readonly persistent: boolean;
  /** The appliance the page is set to. Defaults to the microwave. */
  getAppliance(): Appliance;
  /** Saves the appliance choice. Throws a RangeError if it is not a known appliance. */
  setAppliance(appliance: Appliance): void;
  /** Your microwave's wattage, or null if none has been saved. */
  getMicrowaveWatts(): number | null;
  /** Saves your microwave's wattage. Throws a RangeError if it is not a valid wattage. */
  setMicrowaveWatts(watts: number): void;
  /** "auto" follows the system setting. */
  getTheme(): ThemePreference;
  /** Saves the theme choice. Throws a RangeError if it is not a valid choice. */
  setTheme(theme: ThemePreference): void;
  /** °C or °F, or null if the user hasn't picked one (the app then picks from the device's location). */
  getTemperatureUnit(): TemperatureUnit | null;
  /** Saves the temperature unit. Throws a RangeError if it is not "C" or "F". */
  setTemperatureUnit(unit: TemperatureUnit): void;
  /** Microwave packages, sorted by name, case-insensitive. */
  listPackages(): SavedPackage[];
  /** Creates a microwave package, or updates the one with `input.id`. Returns the saved package. */
  savePackage(input: PackageInput): SavedPackage;
  /** Deletes a microwave package. Returns false if there was no package with that id. */
  deletePackage(id: string): boolean;
  /** Air fryer packages, sorted by name, case-insensitive. */
  listAirFryerPackages(): AirFryerPackage[];
  /** Creates an air fryer package, or updates the one with `input.id`. Returns the saved package. */
  saveAirFryerPackage(input: AirFryerPackageInput): AirFryerPackage;
  /** Deletes an air fryer package. Returns false if there was no package with that id. */
  deleteAirFryerPackage(id: string): boolean;
}

export const STORAGE_KEYS = {
  microwave: "lazymicrowave:v1:microwave",
  packages: "lazymicrowave:v1:packages",
  airfryerPackages: "lazymicrowave:v1:airfryer-packages",
  temperatureUnit: "lazymicrowave:v1:temperature-unit",
  // These two are also read by public/theme.js, which applies them before first paint. Keep them in sync.
  appliance: "lazymicrowave:v1:appliance",
  theme: "lazymicrowave:v1:theme",
} as const;

export const MAX_NAME_LENGTH = 60;

/** A unique id for a new package. Uses a UUID when the browser provides one. */
export function newId(): string {
  const c = globalThis.crypto;
  // randomUUID only exists in secure contexts (https or localhost).
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Fields every saved package has, whatever the appliance. */
interface PackageBase {
  id: string;
  name: string;
  updatedAt: number;
}

/**
 * Creates a store backed by `storage`, loading whatever was saved before. Invalid stored
 * values are ignored. Pass `null` to run without persistence.
 *
 * @param now Clock used to timestamp saves. Injected so tests can control it.
 * @param makeId Generates ids for new packages. Injected so tests can control it.
 */
export function createStore(
  storage: KeyValueStorage | null,
  now: () => number = Date.now,
  makeId: () => string = newId,
): Store {
  let persistent = storage !== null;

  /** Reads and parses a key. Returns undefined if it is missing, unreadable, or not JSON. */
  function load(key: string): unknown {
    if (storage === null) return undefined;
    let raw: string | null;
    try {
      raw = storage.getItem(key);
    } catch {
      persistent = false;
      return undefined;
    }
    if (raw === null) return undefined;
    try {
      return JSON.parse(raw);
    } catch {
      return undefined; // corrupt value: ignore it, the next save overwrites it
    }
  }

  /** Writes `value` as JSON. Failures are swallowed and recorded in `persistent`. */
  function save(key: string, value: unknown): void {
    if (storage === null) return;
    try {
      storage.setItem(key, JSON.stringify(value));
    } catch {
      persistent = false; // quota exceeded, private mode, etc.
    }
  }

  /**
   * List, save and delete for one appliance's packages, kept as a JSON array under `key`.
   * `parse` validates one stored entry; malformed entries are dropped on load.
   */
  function packageList<T extends PackageBase>(key: string, parse: (raw: unknown) => T | null) {
    const stored = load(key);
    let items: T[] = Array.isArray(stored) ? stored.map(parse).filter((p): p is T => p !== null) : [];

    return {
      list(): T[] {
        return [...items].sort(
          (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.updatedAt - b.updatedAt,
        );
      },

      /** Saves `fields` under the input's name, as a new package or over the one with `id`. Validates the name. */
      save(id: string | undefined, rawName: string, fields: Omit<T, keyof PackageBase>): T {
        const name = rawName.trim();
        if (name === "") throw new RangeError("Package name is required");
        const existing = id === undefined ? undefined : items.find((p) => p.id === id);
        const saved = {
          id: existing?.id ?? makeId(),
          name: name.slice(0, MAX_NAME_LENGTH),
          ...fields,
          updatedAt: now(),
        } as T;
        items = existing ? items.map((p) => (p.id === saved.id ? saved : p)) : [...items, saved];
        save(key, items);
        return saved;
      },

      delete(id: string): boolean {
        const before = items.length;
        items = items.filter((p) => p.id !== id);
        if (items.length === before) return false;
        save(key, items);
        return true;
      },
    };
  }

  const storedWatts = load(STORAGE_KEYS.microwave);
  let microwaveWatts: number | null = isValidWatts(storedWatts) ? storedWatts : null;

  const storedAppliance = load(STORAGE_KEYS.appliance);
  let appliance: Appliance = isAppliance(storedAppliance) ? storedAppliance : "microwave";

  const storedTheme = load(STORAGE_KEYS.theme);
  let theme: ThemePreference = isThemePreference(storedTheme) ? storedTheme : "auto";

  const storedUnit = load(STORAGE_KEYS.temperatureUnit);
  let temperatureUnit: TemperatureUnit | null = isTemperatureUnit(storedUnit) ? storedUnit : null;

  const microwavePackages = packageList(STORAGE_KEYS.packages, parsePackage);
  const airFryerPackages = packageList(STORAGE_KEYS.airfryerPackages, parseAirFryerPackage);

  return {
    get persistent() {
      return persistent;
    },

    getAppliance() {
      return appliance;
    },

    setAppliance(next) {
      if (!isAppliance(next)) throw new RangeError(`Invalid appliance: ${next}`);
      appliance = next;
      save(STORAGE_KEYS.appliance, next);
    },

    getMicrowaveWatts() {
      return microwaveWatts;
    },

    setMicrowaveWatts(watts) {
      if (!isValidWatts(watts)) throw new RangeError(`Invalid microwave wattage: ${watts}`);
      microwaveWatts = watts;
      save(STORAGE_KEYS.microwave, watts);
    },

    getTheme() {
      return theme;
    },

    setTheme(next) {
      if (!isThemePreference(next)) throw new RangeError(`Invalid theme: ${next}`);
      theme = next;
      save(STORAGE_KEYS.theme, next);
    },

    getTemperatureUnit() {
      return temperatureUnit;
    },

    setTemperatureUnit(unit) {
      if (!isTemperatureUnit(unit)) throw new RangeError(`Invalid temperature unit: ${unit}`);
      temperatureUnit = unit;
      save(STORAGE_KEYS.temperatureUnit, unit);
    },

    listPackages: microwavePackages.list,

    savePackage(input) {
      if (!isValidWatts(input.watts)) throw new RangeError(`Invalid package wattage: ${input.watts}`);
      if (!isValidSeconds(input.seconds)) throw new RangeError(`Invalid package time: ${input.seconds}`);
      return microwavePackages.save(input.id, input.name, { watts: input.watts, seconds: input.seconds });
    },

    deletePackage: microwavePackages.delete,

    listAirFryerPackages: airFryerPackages.list,

    saveAirFryerPackage(input) {
      if (!isValidOvenCelsius(input.ovenCelsius)) throw new RangeError(`Invalid oven temperature: ${input.ovenCelsius}`);
      if (!isValidSeconds(input.seconds)) throw new RangeError(`Invalid package time: ${input.seconds}`);
      return airFryerPackages.save(input.id, input.name, { ovenCelsius: input.ovenCelsius, seconds: input.seconds });
    },

    deleteAirFryerPackage: airFryerPackages.delete,
  };
}

/** The id, name and timestamp of a stored entry, or null if they are malformed. */
function parseBase(raw: unknown): (PackageBase & Record<string, unknown>) | null {
  if (typeof raw !== "object" || raw === null) return null;
  const entry = raw as Record<string, unknown>;
  const { id, name, updatedAt } = entry;
  if (typeof id !== "string" || id === "") return null;
  if (typeof name !== "string" || name.trim() === "") return null;
  return {
    ...entry,
    id,
    name: name.trim().slice(0, MAX_NAME_LENGTH),
    updatedAt: typeof updatedAt === "number" && Number.isFinite(updatedAt) ? updatedAt : 0,
  };
}

/** Validate one stored microwave entry. Anything malformed (hand-edited, from an older version) is dropped. */
function parsePackage(raw: unknown): SavedPackage | null {
  const base = parseBase(raw);
  if (base === null || !isValidWatts(base["watts"]) || !isValidSeconds(base["seconds"])) return null;
  return { id: base.id, name: base.name, watts: base["watts"], seconds: base["seconds"], updatedAt: base.updatedAt };
}

/** Validate one stored air fryer entry. Anything malformed is dropped. */
function parseAirFryerPackage(raw: unknown): AirFryerPackage | null {
  const base = parseBase(raw);
  if (base === null || !isValidOvenCelsius(base["ovenCelsius"]) || !isValidSeconds(base["seconds"])) return null;
  return {
    id: base.id,
    name: base.name,
    ovenCelsius: base["ovenCelsius"],
    seconds: base["seconds"],
    updatedAt: base.updatedAt,
  };
}
