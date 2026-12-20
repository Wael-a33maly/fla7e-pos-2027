/**
 * Unified, safe localStorage helper with consistent namespacing
 * and tenant/user scoping to prevent preference collisions across accounts.
 */
const APP_PREFIX = 'mizan_';

export function buildScopedStorageKey(
  key: string,
  tenantId?: string,
  userId?: string
): string {
  const cleanKey = key.startsWith(APP_PREFIX) ? key.slice(APP_PREFIX.length) : key;
  const parts = [APP_PREFIX.slice(0, -1), cleanKey];
  if (tenantId) parts.push(tenantId);
  if (userId) parts.push(userId);
  return parts.join('_');
}

export function readStorageString(key: string, fallback = ''): string {
  if (typeof window === 'undefined') return fallback;
  try {
    const val = window.localStorage.getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

export function writeStorageString(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function readStorageJson<T>(key: string, fallback: T): T {
  const raw = readStorageString(key, '');
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeStorageJson<T>(key: string, value: T): void {
  try {
    writeStorageString(key, JSON.stringify(value));
  } catch {
    // Ignore serialization errors
  }
}

export function removeStorageKey(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}
