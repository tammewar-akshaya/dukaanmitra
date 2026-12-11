// Lightweight in-memory stale-while-revalidate cache so tab switches are instant.
const store = new Map();

export function getCached(key) {
  return store.get(key) ?? null;
}

export function setCached(key, value) {
  store.set(key, value);
}

export function clearCache() {
  store.clear();
}
