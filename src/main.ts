// UI wiring: reads the form fields, shows the converted time, and manages saved packages.
//
// The page has two modes, picked from the menu in the title. Microwave mode converts by
// wattage. Air fryer mode converts a package's oven instructions (see calc.ts for why).
// Parts of the page that belong to one mode are marked data-only="microwave|airfryer"
// in index.html and shown or hidden by CSS, based on <html data-appliance>.

import {
  MAX_WATTS,
  MIN_WATTS,
  OVEN_RANGE,
  adjustSeconds,
  airFryerCelsius,
  airFryerSeconds,
  formatDuration,
  formatTemperature,
  fromCelsius,
  isTemperatureUnit,
  isValidOvenTemp,
  isValidSeconds,
  isValidWatts,
  powerRatio,
  toCelsius,
  toSeconds,
  type TemperatureUnit,
} from "./calc.ts";
import { defaultTemperatureUnit } from "./locale.ts";
import {
  createStore,
  isAppliance,
  type AirFryerPackage,
  type Appliance,
  type KeyValueStorage,
  type SavedPackage,
  type ThemePreference,
} from "./storage.ts";

/** Per-appliance text that index.html can't hold statically. */
const APPLIANCES: Record<Appliance, { title: string; namePlaceholder: string }> = {
  microwave: { title: "lazymicrowave", namePlaceholder: "e.g. Mac & cheese cup" },
  airfryer: { title: "lazyairfryer", namePlaceholder: "e.g. Frozen fries" },
};

const PRESET_WATTS = [600, 700, 800, 900, 1000, 1100, 1200];

/** Common oven temperatures on packages, per unit. */
const PRESET_OVEN_TEMPS: Record<TemperatureUnit, readonly number[]> = {
  C: [160, 180, 190, 200, 220],
  F: [325, 350, 375, 400, 425],
};

const UNIT_NAMES: Record<TemperatureUnit, string> = { C: "degrees Celsius", F: "degrees Fahrenheit" };

// ---------- Elements ----------

/** Looks up an element by id. Throws if it is missing, so a broken index.html fails loudly. */
function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`Missing #${id} in index.html`);
  return node as T;
}

const applianceTitle = byId<HTMLElement>("appliance-title");
const applianceSelect = byId<HTMLSelectElement>("appliance");
const form = byId<HTMLFormElement>("pkg-form");
const myWattsInput = byId<HTMLInputElement>("my-watts");
const nameInput = byId<HTMLInputElement>("pkg-name");
const pkgWattsInput = byId<HTMLInputElement>("pkg-watts");
const pkgTempInput = byId<HTMLInputElement>("pkg-temp");
const pkgTempUnit = byId<HTMLElement>("pkg-temp-unit");
const minInput = byId<HTMLInputElement>("pkg-min");
const secInput = byId<HTMLInputElement>("pkg-sec");
const myChips = byId<HTMLElement>("my-chips");
const pkgChips = byId<HTMLElement>("pkg-chips");
const tempChips = byId<HTMLElement>("temp-chips");
const resultEl = byId<HTMLElement>("result");
const resultTime = byId<HTMLElement>("result-time");
const resultTemp = byId<HTMLElement>("result-temp");
const resultDetail = byId<HTMLElement>("result-detail");
const saveButton = byId<HTMLButtonElement>("save");
const cancelButton = byId<HTMLButtonElement>("cancel-edit");
const statusEl = byId<HTMLElement>("status");
const storageWarning = byId<HTMLElement>("storage-warning");
const savedList = byId<HTMLUListElement>("saved-list");
const emptyHint = byId<HTMLElement>("empty");
const themeButtons = document.querySelectorAll<HTMLButtonElement>("#theme-toggle button");
const unitButtons = document.querySelectorAll<HTMLButtonElement>("#unit-toggle button");

// ---------- State ----------

/** Returns localStorage if it can be written to, otherwise null (the app then runs without saving). */
function openStorage(): KeyValueStorage | null {
  try {
    const storage = window.localStorage;
    storage.setItem("lazymicrowave:probe", "1");
    storage.removeItem("lazymicrowave:probe");
    return storage;
  } catch {
    return null; // blocked or unavailable
  }
}

const store = createStore(openStorage());

/** The unit used until the user picks one, based on the device's time zone (or language). */
const DEFAULT_UNIT = defaultTemperatureUnit(Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.language);

/** °C or °F: the user's choice, or the default for where they are. */
function unit(): TemperatureUnit {
  return store.getTemperatureUnit() ?? DEFAULT_UNIT;
}

/** True when the page is in air fryer mode. */
function isAirFryer(): boolean {
  return store.getAppliance() === "airfryer";
}

/** Id of the package being edited, or null when the form is creating a new one. */
let editingId: string | null = null;

// ---------- Reading the form ----------

type FieldRead = { ok: true; value: number } | { ok: false; reason: "empty" | "invalid" };

/** True if the field is empty. A field with unparseable text (like "e") is not blank. */
function isBlank(input: HTMLInputElement): boolean {
  // A number input holding text like "e" reports value "" but validity.badInput.
  return input.value.trim() === "" && !input.validity.badInput;
}

/** Reads a wattage field, reporting whether it is empty, invalid, or a usable value. */
function readWatts(input: HTMLInputElement): FieldRead {
  if (isBlank(input)) return { ok: false, reason: "empty" };
  const n = input.valueAsNumber;
  return isValidWatts(n) ? { ok: true, value: n } : { ok: false, reason: "invalid" };
}

/** Reads the oven temperature field, in the current unit. */
function readOvenTemp(): FieldRead {
  if (isBlank(pkgTempInput)) return { ok: false, reason: "empty" };
  const n = pkgTempInput.valueAsNumber;
  return isValidOvenTemp(n, unit()) ? { ok: true, value: n } : { ok: false, reason: "invalid" };
}

/** Minutes and seconds combined. Leaving one of the two blank counts as zero. */
function readDuration(): FieldRead {
  const minBlank = isBlank(minInput);
  const secBlank = isBlank(secInput);
  if (minBlank && secBlank) return { ok: false, reason: "empty" };

  const minutes = minBlank ? 0 : minInput.valueAsNumber;
  const seconds = secBlank ? 0 : secInput.valueAsNumber;
  if (!Number.isInteger(minutes) || !Number.isInteger(seconds)) return { ok: false, reason: "invalid" };
  if (minutes < 0 || seconds < 0 || seconds > 59) return { ok: false, reason: "invalid" };

  const total = toSeconds(minutes, seconds);
  return isValidSeconds(total) ? { ok: true, value: total } : { ok: false, reason: "invalid" };
}

/** The message for an unusable time field. */
function durationProblem(duration: FieldRead & { ok: false }): string {
  return duration.reason === "empty"
    ? "Enter the cook time from the package."
    : "Time should be between 0:01 and 99:59, with seconds under 60.";
}

/** Microwave mode: the message for the first field that is not ready, or "" if all are. */
function microwaveProblem(mw: FieldRead, pw: FieldRead, duration: FieldRead): string {
  if (!mw.ok) {
    return mw.reason === "empty"
      ? "Enter your microwave's wattage to get started."
      : `Your microwave's wattage should be between ${MIN_WATTS} and ${MAX_WATTS} W.`;
  }
  if (!pw.ok) {
    return pw.reason === "empty"
      ? "Enter the wattage the package assumes."
      : `The package's wattage should be between ${MIN_WATTS} and ${MAX_WATTS} W.`;
  }
  return duration.ok ? "" : durationProblem(duration);
}

/** Air fryer mode: the message for the first field that is not ready, or "" if all are. */
function airFryerProblem(temp: FieldRead, duration: FieldRead): string {
  if (!temp.ok) {
    const u = unit();
    return temp.reason === "empty"
      ? "Enter the oven temperature from the package."
      : `Oven temperature should be between ${OVEN_RANGE[u].min} and ${OVEN_RANGE[u].max}°${u}.`;
  }
  return duration.ok ? "" : durationProblem(duration);
}

// ---------- Rendering ----------

/** Recomputes the converted time from the form fields and updates the result panel and Save button. */
function renderResult(): void {
  if (isAirFryer()) renderAirFryerResult();
  else renderMicrowaveResult();
}

/** Microwave mode: package time scaled by the ratio of the wattages. */
function renderMicrowaveResult(): void {
  const mw = readWatts(myWattsInput);
  const pw = readWatts(pkgWattsInput);
  const duration = readDuration();

  if (mw.ok && pw.ok && duration.ok) {
    const adjusted = adjustSeconds(duration.value, pw.value, mw.value);
    const ratio = powerRatio(pw.value, mw.value);
    showResult(
      formatDuration(adjusted),
      `${formatDuration(duration.value)} at ${pw.value} W → ` +
        `${formatDuration(adjusted)} at ${mw.value} W (×${ratio.toFixed(2)})`,
    );
  } else {
    showIdle(microwaveProblem(mw, pw, duration));
  }

  // A package can be saved without knowing your own wattage.
  saveButton.disabled = nameInput.value.trim() === "" || !pw.ok || !duration.ok;
  syncChips(myChips, mw.ok ? mw.value : null);
  syncChips(pkgChips, pw.ok ? pw.value : null);
}

/** Air fryer mode: the oven instructions, cooler and shorter. */
function renderAirFryerResult(): void {
  const u = unit();
  const temp = readOvenTemp();
  const duration = readDuration();

  if (temp.ok && duration.ok) {
    resultTemp.textContent = `at ${formatTemperature(airFryerCelsius(toCelsius(temp.value, u)), u, 5)}`;
    showResult(
      formatDuration(airFryerSeconds(duration.value)),
      `Oven: ${temp.value}°${u} for ${formatDuration(duration.value)}. Start checking a few minutes early.`,
    );
  } else {
    resultTemp.textContent = `at --°${u}`;
    showIdle(airFryerProblem(temp, duration));
  }

  saveButton.disabled = nameInput.value.trim() === "" || !temp.ok || !duration.ok;
  syncChips(tempChips, temp.ok ? temp.value : null);
}

/** Lights up the result panel with a time and a line of detail. */
function showResult(time: string, detail: string): void {
  resultEl.dataset["state"] = "ready";
  resultTime.textContent = time;
  resultDetail.textContent = detail;
}

/** Dims the result panel and shows what is still needed. */
function showIdle(problem: string): void {
  resultEl.dataset["state"] = "idle";
  resultTime.textContent = "--:--";
  resultDetail.textContent = problem;
}

/**
 * Fills `container` with preset buttons for `values`. Clicking one fills `input`.
 * `unitName` is spoken after the number, e.g. "watts".
 */
function renderChips(container: HTMLElement, input: HTMLInputElement, values: readonly number[], unitName: string): void {
  container.replaceChildren(
    ...values.map((value) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.textContent = String(value);
      chip.dataset["value"] = String(value);
      chip.setAttribute("aria-label", `${value} ${unitName}`);
      chip.setAttribute("aria-pressed", "false");
      chip.addEventListener("click", () => {
        input.value = String(value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      return chip;
    }),
  );
}

/** Marks the chip matching `selected` as pressed and the others as not pressed. */
function syncChips(container: HTMLElement, selected: number | null): void {
  for (const chip of container.querySelectorAll<HTMLButtonElement>(".chip")) {
    chip.setAttribute("aria-pressed", String(chip.dataset["value"] === String(selected)));
  }
}

/** Redraws the saved packages for the current appliance, or shows the empty hint if there are none. */
function renderList(): void {
  const items = isAirFryer() ? store.listAirFryerPackages().map(airFryerItem) : microwaveItems();
  emptyHint.hidden = items.length > 0;
  savedList.replaceChildren(...items);
}

/** List entries for saved microwave packages, timed for your wattage if it is known. */
function microwaveItems(): HTMLLIElement[] {
  const mw = readWatts(myWattsInput);
  return store.listPackages().map((pkg) => {
    // The time for *your* microwave, recomputed every render so it follows changes to your wattage.
    const time = mw.ok
      ? [srOnly("Cook for "), formatDuration(adjustSeconds(pkg.seconds, pkg.watts, mw.value))]
      : [srOnly("Enter your microwave's wattage to see the time. "), "--:--"];
    return renderItem(pkg.name, `${formatDuration(pkg.seconds)} at ${pkg.watts} W on the package`, time, {
      edit: () => startMicrowaveEdit(pkg),
      remove: () => deletePackage(pkg.id, pkg.name, () => store.deletePackage(pkg.id)),
    });
  });
}

/** A list entry for a saved air fryer package, shown in the current temperature unit. */
function airFryerItem(pkg: AirFryerPackage): HTMLLIElement {
  const u = unit();
  const temp = document.createElement("span");
  temp.className = "saved-temp";
  temp.textContent = formatTemperature(airFryerCelsius(pkg.ovenCelsius), u, 5);
  return renderItem(
    pkg.name,
    `Oven: ${formatTemperature(pkg.ovenCelsius, u)} for ${formatDuration(pkg.seconds)}`,
    [srOnly("Air fry for "), formatDuration(airFryerSeconds(pkg.seconds)), srOnly(" at "), temp],
    {
      edit: () => startAirFryerEdit(pkg),
      remove: () => deletePackage(pkg.id, pkg.name, () => store.deleteAirFryerPackage(pkg.id)),
    },
  );
}

/** Builds one list entry. `time` is the content of the amber time display on the right. */
function renderItem(
  title: string,
  metaText: string,
  time: readonly (string | Node)[],
  actions: { edit: () => void; remove: () => void },
): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "saved-item";

  const name = document.createElement("p");
  name.className = "saved-name";
  name.textContent = title;

  const meta = document.createElement("p");
  meta.className = "saved-meta";
  meta.textContent = metaText;

  const display = document.createElement("p");
  display.className = "saved-time";
  display.append(...time);

  const buttons = document.createElement("div");
  buttons.className = "saved-actions";
  buttons.append(
    textButton("Edit", "link", `Edit ${title}`, actions.edit),
    textButton("Delete", "link danger", `Delete ${title}`, actions.remove),
  );

  li.append(name, display, meta, buttons);
  return li;
}

/** A span that only screen readers announce. */
function srOnly(text: string): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = "sr-only";
  span.textContent = text;
  return span;
}

/** Creates a button with a visible label, an accessible name, and a click handler. */
function textButton(label: string, className: string, ariaLabel: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.setAttribute("aria-label", ariaLabel);
  button.addEventListener("click", onClick);
  return button;
}

let statusTimer: number | undefined;

/** Shows a short message in the status line. It clears itself after 4 seconds. */
function setStatus(message: string): void {
  statusEl.textContent = message;
  window.clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => {
    statusEl.textContent = "";
  }, 4000);
}

/** Shows the "changes won't be saved" warning when the store is not persisting. */
function renderStorageWarning(): void {
  storageWarning.hidden = store.persistent;
}

// ---------- Theme, appliance and unit ----------

/** Mirrors the theme-color tags in index.html. */
const THEME_COLORS = { light: "#fbf6ee", dark: "#17130f" } as const;

/**
 * Sets the page theme. "auto" removes the override so the system setting applies.
 * Also updates the browser toolbar colour and the theme toggle's pressed state.
 */
function applyTheme(theme: ThemePreference): void {
  const root = document.documentElement;
  if (theme === "auto") delete root.dataset["theme"];
  else root.dataset["theme"] = theme;

  // The browser toolbar colour should match a forced theme, not the system one.
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const scheme = meta.media.includes("dark") ? "dark" : "light";
    meta.content = THEME_COLORS[theme === "auto" ? scheme : theme];
  }

  for (const button of themeButtons) {
    button.setAttribute("aria-pressed", String(button.dataset["theme"] === theme));
  }
}

/**
 * Switches the page to the current appliance: shows its parts of the page and updates the
 * title. The package form and saved list are refreshed by the caller.
 */
function applyAppliance(): void {
  const appliance = store.getAppliance();
  document.documentElement.dataset["appliance"] = appliance;
  document.title = APPLIANCES[appliance].title;
  applianceSelect.value = appliance;
  nameInput.placeholder = APPLIANCES[appliance].namePlaceholder;
  fitApplianceSelect();
}

/** Shows the current temperature unit on the toggle, the oven temperature field and its presets. */
function applyUnit(): void {
  const u = unit();
  for (const button of unitButtons) {
    button.setAttribute("aria-pressed", String(button.dataset["unit"] === u));
  }
  pkgTempUnit.textContent = `°${u}`;
  pkgTempInput.min = String(OVEN_RANGE[u].min);
  pkgTempInput.max = String(OVEN_RANGE[u].max);
  pkgTempInput.placeholder = u === "C" ? "e.g. 200" : "e.g. 400";
  renderChips(tempChips, pkgTempInput, PRESET_OVEN_TEMPS[u], UNIT_NAMES[u]);
}

/**
 * Shrinks the title menu to the selected name so the arrow sits next to the word, and
 * reserves room for the longest name so the header layout doesn't change when switching.
 */
function fitApplianceSelect(): void {
  const style = getComputedStyle(applianceSelect);
  const pad = Number.parseFloat(style.paddingRight) || 0;
  const probe = document.createElement("span");
  probe.style.font = style.font;
  probe.style.letterSpacing = style.letterSpacing;
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.whiteSpace = "nowrap";
  document.body.append(probe);

  /** Width the select needs to show `text` plus the arrow. */
  const widthFor = (text: string): number => {
    probe.textContent = text;
    return Math.ceil(probe.getBoundingClientRect().width + pad);
  };

  const selected = applianceSelect.selectedOptions[0];
  if (selected !== undefined) applianceSelect.style.width = `${widthFor(selected.text)}px`;
  applianceTitle.style.minWidth = `${Math.max(...Array.from(applianceSelect.options, (o) => widthFor(o.text)))}px`;
  probe.remove();
}

// ---------- Actions ----------

/** Saves the form as a new package, or as an update if one is being edited. Does nothing if the form is invalid. */
function savePackage(): void {
  const name = nameInput.value.trim();
  const duration = readDuration();
  if (name === "" || !duration.ok) return;

  const id = editingId ?? undefined;
  let savedName: string;
  if (isAirFryer()) {
    const temp = readOvenTemp();
    if (!temp.ok) return;
    const ovenCelsius = toCelsius(temp.value, unit());
    savedName = store.saveAirFryerPackage({ id, name, ovenCelsius, seconds: duration.value }).name;
  } else {
    const pw = readWatts(pkgWattsInput);
    if (!pw.ok) return;
    savedName = store.savePackage({ id, name, watts: pw.value, seconds: duration.value }).name;
  }

  const wasEditing = editingId !== null;
  resetForm();
  renderList();
  renderStorageWarning();
  setStatus(`${wasEditing ? "Updated" : "Saved"} “${savedName}”.`);

  // Ask the browser not to evict our data when it is short on space. Best effort.
  navigator.storage?.persist?.().catch(() => undefined);
}

/** Fills the form with a saved microwave package so it can be changed. */
function startMicrowaveEdit(pkg: SavedPackage): void {
  pkgWattsInput.value = String(pkg.watts);
  startEdit(pkg.id, pkg.name, pkg.seconds);
}

/** Fills the form with a saved air fryer package, in the current unit, so it can be changed. */
function startAirFryerEdit(pkg: AirFryerPackage): void {
  pkgTempInput.value = String(Math.round(fromCelsius(pkg.ovenCelsius, unit())));
  startEdit(pkg.id, pkg.name, pkg.seconds);
}

/** Fills in the fields every package has, switches the form to editing, then scrolls to it. */
function startEdit(id: string, name: string, seconds: number): void {
  editingId = id;
  nameInput.value = name;
  minInput.value = String(Math.floor(seconds / 60));
  secInput.value = String(seconds % 60);
  saveButton.textContent = "Update package";
  cancelButton.hidden = false;
  renderResult();

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  form.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
}

/** Deletes a package with `remove` after the user confirms. Clears the form if it was being edited. */
function deletePackage(id: string, name: string, remove: () => void): void {
  if (!window.confirm(`Delete “${name}”?`)) return;
  remove();
  if (editingId === id) resetForm();
  renderList();
  renderStorageWarning();
  setStatus(`Deleted “${name}”.`);
}

/** Clears the package form and returns it to "create new" mode. */
function resetForm(): void {
  editingId = null;
  for (const input of [nameInput, pkgWattsInput, pkgTempInput, minInput, secInput]) input.value = "";
  saveButton.textContent = "Save package";
  cancelButton.hidden = true;
  renderResult();
}

// ---------- Wiring ----------

applianceSelect.addEventListener("change", () => {
  const next = applianceSelect.value;
  if (!isAppliance(next)) {
    applianceSelect.value = store.getAppliance();
    return;
  }
  const wasEditing = editingId !== null;
  store.setAppliance(next);
  applyAppliance();
  resetForm();
  renderList();
  renderStorageWarning();
  setStatus(`${wasEditing ? "Edit cancelled. " : ""}Switched to ${APPLIANCES[next].title}.`);
});

myWattsInput.addEventListener("input", () => {
  const mw = readWatts(myWattsInput);
  if (mw.ok) {
    store.setMicrowaveWatts(mw.value);
    renderStorageWarning();
  }
  renderResult();
  renderList(); // saved packages show the time for the current wattage
});

for (const input of [nameInput, pkgWattsInput, pkgTempInput, minInput, secInput]) {
  input.addEventListener("input", renderResult);
}

for (const button of themeButtons) {
  button.addEventListener("click", () => {
    const theme = button.dataset["theme"];
    if (theme !== "auto" && theme !== "light" && theme !== "dark") return;
    store.setTheme(theme);
    applyTheme(theme);
    renderStorageWarning();
  });
}

for (const button of unitButtons) {
  button.addEventListener("click", () => {
    const next = button.dataset["unit"];
    if (!isTemperatureUnit(next)) return;
    // Convert a temperature already typed in, so it keeps its meaning. That also lets you
    // enter a package in the other unit: switch, type it, and switch back.
    const before = unit();
    const typed = readOvenTemp();
    store.setTemperatureUnit(next);
    if (typed.ok && next !== before) {
      pkgTempInput.value = String(Math.round(fromCelsius(toCelsius(typed.value, before), next)));
    }
    applyUnit();
    renderResult();
    renderList(); // saved packages are shown in the chosen unit
    renderStorageWarning();
  });
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  savePackage();
});

cancelButton.addEventListener("click", () => {
  resetForm();
  setStatus("Edit cancelled.");
});

renderChips(myChips, myWattsInput, PRESET_WATTS, "watts");
renderChips(pkgChips, pkgWattsInput, PRESET_WATTS, "watts");

const savedWatts = store.getMicrowaveWatts();
if (savedWatts !== null) myWattsInput.value = String(savedWatts);

applyTheme(store.getTheme());
applyAppliance();
applyUnit();
renderResult();
renderList();
renderStorageWarning();

// ---------- Offline support ----------

// A new version reaches the app like this: the page loads from the service worker's cache,
// the browser checks sw.js for changes, and a changed one downloads the new files, then
// takes over (sw.ts calls skipWaiting and clients.claim). The page that is already open
// is still the old version, so we reload it then. Without that, the update would only
// show on the next launch, and an iOS home-screen app is often resumed rather than relaunched.

/** True when the package form is empty and not editing, so reloading loses nothing. */
function formIsUntouched(): boolean {
  return editingId === null && [nameInput, pkgWattsInput, pkgTempInput, minInput, secInput].every(isBlank);
}

if ("serviceWorker" in navigator) {
  // The first worker taking over (on the first visit) is not an update; any later one is.
  // Tracked across the page's lifetime, since a page opened on the first visit can stay open
  // through later deploys.
  let controlled = navigator.serviceWorker.controller !== null;
  let reloading = false;

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    const wasControlled = controlled;
    controlled = true;
    if (!wasControlled || reloading) return;
    if (formIsUntouched()) {
      reloading = true;
      window.location.reload();
    } else {
      setStatus("A new version is ready. It will load next time you open the app.");
    }
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js")
      .then((registration) => {
        // Coming back to a resumed app doesn't load a page, so the browser wouldn't check
        // for updates on its own. Offline, the check just fails and the current version stays.
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") registration.update().catch(() => undefined);
        });
      })
      .catch((error: unknown) => {
        console.warn("Service worker registration failed:", error);
      });
  });
}
