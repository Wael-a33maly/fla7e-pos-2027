import { User, UserAuthMode } from '../types/pos';

const OFFLINE_CREDENTIAL_STORAGE_KEY = 'mizan_offline_pin_verifiers_v1';

interface StoredOfflineCredentialRecord {
  authMode?: UserAuthMode;
  pinDigest?: string;
  passwordDigest?: string;
}

type StoredOfflineVerifierEntry = string | StoredOfflineCredentialRecord;

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const bytes = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic non-crypto fallback for plain HTTP non-localhost origins
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function readVerifiers(): Record<string, StoredOfflineVerifierEntry> {
  try {
    const raw = localStorage.getItem(OFFLINE_CREDENTIAL_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeVerifiers(map: Record<string, StoredOfflineVerifierEntry>): void {
  try {
    localStorage.setItem(OFFLINE_CREDENTIAL_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota
  }
}

function normalizeEntry(raw?: StoredOfflineVerifierEntry): StoredOfflineCredentialRecord {
  if (!raw) return {};
  if (typeof raw === 'string') {
    return { authMode: 'pin', pinDigest: raw };
  }
  return typeof raw === 'object' ? { ...raw } : {};
}

export function resolveEffectiveUserAuthMode(u: Pick<User, 'authMode' | 'hasPin' | 'pinCode' | 'hasPassword' | 'password'>): UserAuthMode {
  if (u.authMode === 'pin' || u.authMode === 'password' || u.authMode === 'both') {
    return u.authMode;
  }
  const hasPinCred = Boolean(u.hasPin || (u.pinCode && u.pinCode.trim().length > 0));
  const hasPassCred = Boolean(u.hasPassword || (typeof u.password === 'string' && u.password.length > 0));
  if (hasPinCred && hasPassCred) return 'both';
  if (hasPassCred && !hasPinCred) return 'password';
  return 'pin';
}

export async function saveOfflinePinVerifier(userId: string, pin: string): Promise<void> {
  const clean = String(pin || '').trim();
  if (!userId || !clean) return;
  const digest = await sha256Hex(`mizan_offline_pin_v1:${userId}:${clean}`);
  const map = readVerifiers();
  const prev = normalizeEntry(map[userId]);
  map[userId] = {
    ...prev,
    authMode: prev.authMode === 'both' ? 'both' : 'pin',
    pinDigest: digest,
  };
  writeVerifiers(map);
}

export async function saveOfflineCredentialVerifier(
  userId: string,
  secret: string,
  opts?: { authMode?: UserAuthMode }
): Promise<void> {
  if (!userId || !secret) return;
  const cleanPin = secret.trim();
  const isPinShape = /^\d{4,10}$/.test(cleanPin);
  const map = readVerifiers();
  const prev = normalizeEntry(map[userId]);
  const mode = opts?.authMode || prev.authMode || (isPinShape ? 'pin' : 'password');

  const next: StoredOfflineCredentialRecord = {
    ...prev,
    authMode: mode,
  };

  if (mode === 'pin') {
    next.pinDigest = await sha256Hex(`mizan_offline_pin_v1:${userId}:${cleanPin}`);
    delete next.passwordDigest;
  } else if (mode === 'password') {
    next.passwordDigest = await sha256Hex(`mizan_offline_pwd_v1:${userId}:${secret}`);
    delete next.pinDigest;
  } else {
    // 'both': store PIN digest if numeric PIN format, and always store password digest if matching password login
    if (isPinShape) {
      next.pinDigest = await sha256Hex(`mizan_offline_pin_v1:${userId}:${cleanPin}`);
    } else {
      next.passwordDigest = await sha256Hex(`mizan_offline_pwd_v1:${userId}:${secret}`);
    }
  }

  map[userId] = next;
  writeVerifiers(map);
}

export async function syncOfflineUserCredentialConfig(user: User): Promise<void> {
  if (!user?.id) return;
  const mode = resolveEffectiveUserAuthMode(user);
  const map = readVerifiers();
  const next: StoredOfflineCredentialRecord = {
    ...normalizeEntry(map[user.id]),
    authMode: mode,
  };

  const cleanPin = String(user.pinCode || '').trim();
  if (mode === 'password') {
    delete next.pinDigest;
  } else if (cleanPin && /^\d{4,10}$/.test(cleanPin)) {
    next.pinDigest = await sha256Hex(`mizan_offline_pin_v1:${user.id}:${cleanPin}`);
  }

  if (mode === 'pin') {
    delete next.passwordDigest;
  } else if (typeof user.password === 'string' && user.password.length > 0) {
    next.passwordDigest = await sha256Hex(`mizan_offline_pwd_v1:${user.id}:${user.password}`);
  }

  map[user.id] = next;
  writeVerifiers(map);
}

export async function findMatchingOfflineUsers(
  users: User[],
  secret: string,
  chosenUserId?: string
): Promise<User[]> {
  if (!secret || secret.length === 0) return [];
  const cleanPin = secret.trim();
  const verifiers = readVerifiers();
  const activeUsers = users.filter(
    (u) => u.active !== false && (!chosenUserId || u.id === chosenUserId)
  );
  const matches: User[] = [];
  for (const u of activeUsers) {
    const mode = resolveEffectiveUserAuthMode(u);
    const stored = normalizeEntry(verifiers[u.id]);
    let matched = false;

    if (mode === 'pin' || mode === 'both') {
      if (cleanPin && u.pinCode && String(u.pinCode).trim() === cleanPin) {
        matched = true;
      } else if (cleanPin && stored.pinDigest) {
        const candidatePin = await sha256Hex(`mizan_offline_pin_v1:${u.id}:${cleanPin}`);
        if (candidatePin === stored.pinDigest) {
          matched = true;
        }
      }
    }

    if (!matched && (mode === 'password' || mode === 'both')) {
      if (typeof u.password === 'string' && u.password.length > 0 && u.password === secret) {
        matched = true;
      } else if (stored.passwordDigest) {
        const candidatePwd = await sha256Hex(`mizan_offline_pwd_v1:${u.id}:${secret}`);
        if (candidatePwd === stored.passwordDigest) {
          matched = true;
        }
      }
    }

    if (matched) {
      matches.push(u);
    }
  }
  return matches;
}
