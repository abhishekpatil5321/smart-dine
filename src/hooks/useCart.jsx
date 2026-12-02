
import React, { createContext, useContext, useEffect, useMemo, useState } from "react";

const CartContext = createContext(null);
const CART_STORAGE_KEY = 'smartdine_cart';
const MAX_ITEM_QUANTITY = 99;

function loadCart() {
  try {
    const storedItems = JSON.parse(window.sessionStorage.getItem(CART_STORAGE_KEY) || '[]');
    if (!Array.isArray(storedItems)) return [];

    return storedItems.filter((item) => (
      typeof item?.$id === 'string' &&
      /^[1-9]\d*$/.test(item.$id) &&
      typeof item.Name === 'string' &&
      Number.isFinite(Number(item.Price)) &&
      Number.isInteger(item.qty) &&
      item.qty > 0 &&
      item.qty <= MAX_ITEM_QUANTITY
    ));
  } catch {
    return [];
  }
}

export function CartProvider({ children }) {
  const [items, setItems] = useState(loadCart);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
    } catch {}
  }, [items]);

  const add = (food) => {
    setItems((current) => {
      const existing = current.find((item) => item.$id === food.$id);

      if (existing) {
        return current.map((item) =>
          item.$id === food.$id
            ? { ...item, qty: Math.min(item.qty + 1, MAX_ITEM_QUANTITY) }
            : item
        );
      }

      return [...current, { ...food, qty: 1 }];
    });
  };

  const change = (id, qty) => {
    setItems((current) =>
      current
        .map((item) =>
          item.$id === id ? { ...item, qty: Math.min(Math.trunc(Number(qty) || 0), MAX_ITEM_QUANTITY) } : item
        )
        .filter((item) => item.qty > 0)
    );
  };

  const clear = () => setItems([]);

  const total = useMemo(
    () =>
      items.reduce(
        (sum, item) => sum + Number(item.Price) * item.qty,
        0
      ),
    [items]
  );

  const count = items.reduce((sum, item) => sum + item.qty, 0);

  return (
    <CartContext.Provider
      value={{ items, add, change, clear, total, count }}
    >
      {children}
    </CartContext.Provider>
  );
}

export const useCart = () => {
  const context = useContext(CartContext);

  if (!context) {
    throw new Error("useCart must be used inside CartProvider");
  }

  return context;
};
