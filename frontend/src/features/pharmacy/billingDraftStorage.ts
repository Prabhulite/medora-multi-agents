type SessionStore = Pick<Storage, 'getItem' | 'setItem'>;

export function readBillingDraft<T>(store: SessionStore, key: string): Partial<T> {
  try { const value = JSON.parse(store.getItem(key) || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; }
}

export function writeBillingDraft(store: SessionStore, key: string, value: unknown): boolean {
  try { store.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
