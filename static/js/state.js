const listeners = new Set();

const state = {
  user: null,
  locked: false,
  dialogs: [],
  unreadTotal: 0,
  motion: "full",
  route: "",
};

export const store = {
  get() {
    return state;
  },

  set(patch) {
    Object.assign(state, patch);
    listeners.forEach((fn) => fn(state));
  },

  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export function prefersReducedMotion() {
  return (
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.dataset.motion === "reduced"
  );
}
