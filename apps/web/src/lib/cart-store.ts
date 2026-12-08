"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  cartStorageSchema,
  type CartLineInput,
  type CartStoragePayload,
} from "@haatghor/shared";

const CART_CHANGE_EVENT = "hg-cart-change";

const EMPTY_ITEMS: CartLineInput[] = [];
export const EMPTY_CART_SNAPSHOT: CartStoragePayload = Object.freeze({
  version: 1,
  items: EMPTY_ITEMS,
});

const snapshotCacheByTenant = new Map<
  string,
  { raw: string | null; value: CartStoragePayload }
>();
const memoryFallbackByTenant = new Map<string, CartStoragePayload>();

function getCartStorageKey(tenantId: string): string {
  return `hg_cart:v1:${tenantId}`;
}

function readRawFromStorage(key: string): { ok: boolean; raw: string | null } {
  if (typeof window === "undefined") {
    return { ok: true, raw: null };
  }
  try {
    return { ok: true, raw: window.localStorage.getItem(key) };
  } catch {
    return { ok: false, raw: null };
  }
}

function writeCartPayload(tenantId: string, payload: CartStoragePayload): void {
  const key = getCartStorageKey(tenantId);
  const normalized: CartStoragePayload = {
    version: 1,
    items: payload.items.slice(0, 50),
  };

  if (typeof window !== "undefined") {
    try {
      const serialized = JSON.stringify(normalized);
      window.localStorage.setItem(key, serialized);
      snapshotCacheByTenant.set(tenantId, {
        raw: serialized,
        value: normalized,
      });
      memoryFallbackByTenant.delete(tenantId);
    } catch {
      memoryFallbackByTenant.set(tenantId, normalized);
      snapshotCacheByTenant.set(tenantId, {
        raw: null,
        value: normalized,
      });
    }

    window.dispatchEvent(
      new CustomEvent(CART_CHANGE_EVENT, { detail: { tenantId } }),
    );
  }
}

function getCartSnapshot(tenantId: string): CartStoragePayload {
  if (typeof window === "undefined") {
    return EMPTY_CART_SNAPSHOT;
  }

  const key = getCartStorageKey(tenantId);
  const read = readRawFromStorage(key);
  if (!read.ok) {
    return memoryFallbackByTenant.get(tenantId) ?? EMPTY_CART_SNAPSHOT;
  }

  const cached = snapshotCacheByTenant.get(tenantId);
  if (cached && cached.raw === read.raw) {
    return cached.value;
  }

  if (read.raw === null) {
    snapshotCacheByTenant.set(tenantId, {
      raw: null,
      value: EMPTY_CART_SNAPSHOT,
    });
    return EMPTY_CART_SNAPSHOT;
  }

  try {
    const parsedJson: unknown = JSON.parse(read.raw);
    const validated = cartStorageSchema.safeParse(parsedJson);
    if (!validated.success) {
      window.localStorage.removeItem(key);
      snapshotCacheByTenant.set(tenantId, {
        raw: null,
        value: EMPTY_CART_SNAPSHOT,
      });
      return EMPTY_CART_SNAPSHOT;
    }

    const frozen: CartStoragePayload = {
      version: 1,
      items: validated.data.items,
    };
    snapshotCacheByTenant.set(tenantId, {
      raw: read.raw,
      value: frozen,
    });
    return frozen;
  } catch {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore storage cleanup failures in restricted modes.
    }
    snapshotCacheByTenant.set(tenantId, {
      raw: null,
      value: EMPTY_CART_SNAPSHOT,
    });
    return EMPTY_CART_SNAPSHOT;
  }
}

function subscribeToCart(tenantId: string, onStoreChange: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  const key = getCartStorageKey(tenantId);
  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === key) {
      onStoreChange();
    }
  };
  const handleCartChange = (event: Event) => {
    const customEvent = event as CustomEvent<{ tenantId?: string } | null>;
    if (
      !customEvent.detail?.tenantId ||
      customEvent.detail.tenantId === tenantId
    ) {
      onStoreChange();
    }
  };

  window.addEventListener("storage", handleStorage);
  window.addEventListener(CART_CHANGE_EVENT, handleCartChange);
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(CART_CHANGE_EVENT, handleCartChange);
  };
}

export function addToTenantCart(
  tenantId: string,
  variantId: string,
  qtyToAdd: number,
  maxStockQty?: number,
): void {
  const current = getCartSnapshot(tenantId);
  const clampMax =
    maxStockQty !== undefined ? Math.min(99, Math.max(0, maxStockQty)) : 99;
  if (clampMax <= 0) {
    return;
  }

  const existingIndex = current.items.findIndex(
    (item) => item.variantId === variantId,
  );
  const nextItems = [...current.items];
  if (existingIndex >= 0) {
    const existing = nextItems[existingIndex];
    if (!existing) {
      return;
    }
    const clampedQty = Math.min(clampMax, Math.max(1, existing.qty + qtyToAdd));
    nextItems[existingIndex] = { variantId, qty: clampedQty };
  } else {
    if (nextItems.length >= 50) {
      return;
    }
    const clampedQty = Math.min(clampMax, Math.max(1, qtyToAdd));
    nextItems.push({ variantId, qty: clampedQty });
  }

  writeCartPayload(tenantId, { version: 1, items: nextItems });
}

export function setTenantCartItemQty(
  tenantId: string,
  variantId: string,
  qty: number,
): void {
  const current = getCartSnapshot(tenantId);
  if (qty <= 0) {
    removeTenantCartItem(tenantId, variantId);
    return;
  }
  const clamped = Math.min(99, Math.max(1, Math.trunc(qty)));
  const nextItems = current.items.map((item) =>
    item.variantId === variantId ? { variantId, qty: clamped } : item,
  );
  writeCartPayload(tenantId, { version: 1, items: nextItems });
}

export function removeTenantCartItem(
  tenantId: string,
  variantId: string,
): void {
  const current = getCartSnapshot(tenantId);
  const nextItems = current.items.filter(
    (item) => item.variantId !== variantId,
  );
  writeCartPayload(tenantId, { version: 1, items: nextItems });
}

export function clearTenantCart(tenantId: string): void {
  writeCartPayload(tenantId, { version: 1, items: [] });
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(`hg_checkout_prefs:v1:${tenantId}`);
    } catch {
      // Ignore storage cleanup failures in restricted modes.
    }
  }
}

export function useTenantCart(tenantId: string) {
  const subscribe = useCallback(
    (onStoreChange: () => void) => subscribeToCart(tenantId, onStoreChange),
    [tenantId],
  );
  const getSnapshot = useCallback(() => getCartSnapshot(tenantId), [tenantId]);
  const getServerSnapshot = useCallback(() => EMPTY_CART_SNAPSHOT, []);

  const cart = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const totalCount = cart.items.reduce((sum, item) => sum + item.qty, 0);

  const addItem = useCallback(
    (variantId: string, qty: number, maxStockQty?: number) => {
      addToTenantCart(tenantId, variantId, qty, maxStockQty);
    },
    [tenantId],
  );

  const setItemQty = useCallback(
    (variantId: string, qty: number) => {
      setTenantCartItemQty(tenantId, variantId, qty);
    },
    [tenantId],
  );

  const removeItem = useCallback(
    (variantId: string) => {
      removeTenantCartItem(tenantId, variantId);
    },
    [tenantId],
  );

  const clearCart = useCallback(() => {
    clearTenantCart(tenantId);
  }, [tenantId]);

  return {
    items: cart.items,
    totalCount,
    addItem,
    setItemQty,
    removeItem,
    clearCart,
  };
}
