const KEY = "olm.prefs";

export const defaultPrefs = {
  motion: "full",
  sounds: true,
  notifications: false,
  previews: true,
  presence: true,
  autoLock: 10,
};

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...defaultPrefs };
    return { ...defaultPrefs, ...JSON.parse(raw) };
  } catch {
    return { ...defaultPrefs };
  }
}

export function savePrefs(patch) {
  const next = { ...loadPrefs(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  applyPrefs(next);
  return next;
}

export function applyPrefs(prefs = loadPrefs()) {
  document.documentElement.dataset.motion = prefs.motion === "reduced" ? "reduced" : "full";
}

export function effectiveReducedMotion(prefs = loadPrefs()) {
  return (
    prefs.motion === "reduced" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
