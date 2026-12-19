const listeners = new Set();
let current = null;
let renderToken = 0;

export function parseHash(hash = window.location.hash) {
  const raw = hash.replace(/^#/, "") || "/";
  const [path, query = ""] = raw.split("?");
  return {
    path: path.startsWith("/") ? path : `/${path}`,
    query: new URLSearchParams(query),
    raw,
  };
}

export function matchPath(pattern, path) {
  const patternParts = pattern.split("/").filter(Boolean);
  const pathParts = path.split("/").filter(Boolean);
  if (patternParts.length !== pathParts.length) return null;

  const params = {};
  for (let i = 0; i < patternParts.length; i += 1) {
    const p = patternParts[i];
    if (p.startsWith(":")) {
      params[p.slice(1)] = decodeURIComponent(pathParts[i]);
    } else if (p !== pathParts[i]) {
      return null;
    }
  }
  return params;
}

export function navigate(path, { replace = false } = {}) {
  const target = path.startsWith("#") ? path : `#${path}`;
  if (window.location.hash === target) {
    emit();
    return;
  }
  if (replace) {
    window.history.replaceState(null, "", target);
    emit();
  } else {
    window.location.hash = target;
  }
}

function emit() {
  const route = parseHash();
  listeners.forEach((fn) => fn(route));
}

export function onRoute(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function startRouter(handler) {
  onRoute(async (route) => {
    const token = ++renderToken;
    if (typeof current === "function") {
      try {
        current();
      } catch {
        /* cleanup must never break navigation */
      }
    }
    current = null;

    const result = await handler(route, token);
    if (token !== renderToken) {
      if (typeof result === "function") result();
      return;
    }
    if (typeof result === "function") current = result;
    else if (result && typeof result.destroy === "function") current = () => result.destroy();
  });

  window.addEventListener("hashchange", emit);
  emit();
}
