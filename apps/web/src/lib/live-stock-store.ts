"use client";

import { createElement, useCallback, useEffect, useSyncExternalStore } from "react";
import { STOREFRONT_COPY, type StoreLocale } from "@haatghor/shared";

type StockMap = Record<string, number>;

const stockByProduct = new Map<string, StockMap>();
const listenersByProduct = new Map<string, Set<() => void>>();

function notifyProductStockListeners(productId: string): void {
  const listeners = listenersByProduct.get(productId);
  if (!listeners) {
    return;
  }
  for (const listener of listeners) {
    listener();
  }
}

export function setLiveProductStock(
  productId: string,
  stockMap: StockMap,
): void {
  stockByProduct.set(productId, stockMap);
  notifyProductStockListeners(productId);
}

function subscribeLiveStock(
  productId: string,
  onStoreChange: () => void,
): () => void {
  let set = listenersByProduct.get(productId);
  if (!set) {
    set = new Set();
    listenersByProduct.set(productId, set);
  }
  set.add(onStoreChange);
  return () => {
    set.delete(onStoreChange);
    if (set.size === 0) {
      listenersByProduct.delete(productId);
    }
  };
}

export function useLiveProductStock(productId: string): StockMap | null {
  const subscribe = useCallback(
    (onStoreChange: () => void) => subscribeLiveStock(productId, onStoreChange),
    [productId],
  );
  const getSnapshot = useCallback(
    () => stockByProduct.get(productId) ?? null,
    [productId],
  );
  const getServerSnapshot = useCallback(() => null, []);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

function formatPrimaryStockLabel(
  stockQty: number | undefined,
  locale: StoreLocale,
): string | null {
  if (stockQty === undefined) {
    return null;
  }
  const copy = STOREFRONT_COPY[locale].pdp;
  if (stockQty <= 0) {
    return copy.outOfStock;
  }
  if (stockQty <= 5) {
    return `${copy.onlyLeftPrefix} ${String(stockQty)} ${copy.onlyLeftSuffix}`;
  }
  return copy.inStock;
}

export function LiveStockHydrator({
  productId,
  stockMap,
  defaultVariantId,
  locale,
}: {
  productId: string;
  stockMap: StockMap;
  defaultVariantId: string | null;
  locale: StoreLocale;
}) {
  useEffect(() => {
    setLiveProductStock(productId, stockMap);
  }, [productId, stockMap]);

  const primaryStock = defaultVariantId ? stockMap[defaultVariantId] : undefined;
  const label = formatPrimaryStockLabel(primaryStock, locale);

  return label
    ? createElement(
        "span",
        { className: "sr-only", "data-testid": "pdp-live-stock-ssr" },
        label,
      )
    : null;
}
