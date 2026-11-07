// Applies the saved theme and appliance before first paint, so a forced theme doesn't flash
// the system one and air fryer mode doesn't flash the microwave layout.
// The full logic lives in src/main.ts. Keys match STORAGE_KEYS.theme and STORAGE_KEYS.appliance.
try {
  var theme = JSON.parse(localStorage.getItem("lazymicrowave:v1:theme"));
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
} catch (e) {}
try {
  var appliance = JSON.parse(localStorage.getItem("lazymicrowave:v1:appliance"));
  if (appliance === "airfryer") document.documentElement.dataset.appliance = appliance;
} catch (e) {}
