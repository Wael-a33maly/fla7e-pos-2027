export interface CustomerDisplayLine {
  id: string;
  name: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  imageUrl?: string;
}

export interface CustomerDisplayState {
  tenantName: string;
  branchName: string;
  logoDataUrl?: string;
  currency: string;
  decimals: number;
  status: 'idle' | 'active' | 'completed';
  items: CustomerDisplayLine[];
  subtotal: number;
  discount: number;
  tax: number;
  taxRate: number;
  netTotal: number;
  tendered?: number;
  change?: number;
  invoiceNumber?: string;
  updatedAt: number;
}

const CHANNEL_NAME = 'a33maly_customer_display_v1';
const STORAGE_KEY = 'a33maly_customer_display_last';

export function publishCustomerDisplay(state: CustomerDisplayState): void {
  try {
    if (typeof window === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(CHANNEL_NAME);
      ch.postMessage(state);
      ch.close();
    }
  } catch {
    // Ignore storage/BroadcastChannel errors in restricted browsers
  }
}

export function readLastCustomerDisplay(): CustomerDisplayState | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CustomerDisplayState;
  } catch {
    return null;
  }
}

export function subscribeCustomerDisplay(
  onUpdate: (state: CustomerDisplayState) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const ch = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;
  if (ch) {
    ch.onmessage = (evt) => {
      if (evt.data && typeof evt.data === 'object') {
        onUpdate(evt.data as CustomerDisplayState);
      }
    };
  }
  const onStorage = (evt: StorageEvent) => {
    if (evt.key === STORAGE_KEY && evt.newValue) {
      try {
        onUpdate(JSON.parse(evt.newValue) as CustomerDisplayState);
      } catch {
        // Ignore malformed payloads
      }
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    ch?.close();
    window.removeEventListener('storage', onStorage);
  };
}
