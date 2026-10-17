import { useState, useEffect, useCallback } from 'react';

const EVENT = 'app-local-storage';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

// ==============================|| HOOKS - LOCAL STORAGE ||============================== //

/** localStorage-backed state shared between all hook instances in this window (and synced across tabs). */
export default function useLocalStorage<ValueType>(
  key: string,
  defaultValue: ValueType
): [ValueType, (v: ValueType | ((prev: ValueType) => ValueType)) => void] {
  const [value, setValue] = useState<ValueType>(() => read(key, defaultValue));

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.storageArea === localStorage && e.key === key) setValue(e.newValue ? JSON.parse(e.newValue) : defaultValue);
    };
    const onLocal = (e: Event) => {
      if ((e as CustomEvent<{ key: string }>).detail?.key === key) setValue(read(key, defaultValue));
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(EVENT, onLocal);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(EVENT, onLocal);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const set = useCallback(
    (newValue: ValueType | ((prev: ValueType) => ValueType)) => {
      setValue((current) => {
        const result = typeof newValue === 'function' ? (newValue as (prev: ValueType) => ValueType)(current) : newValue;
        try {
          localStorage.setItem(key, JSON.stringify(result));
        } catch {
          /* storage unavailable (private mode) — keep in-memory state */
        }
        queueMicrotask(() => window.dispatchEvent(new CustomEvent(EVENT, { detail: { key } })));
        return result;
      });
    },
    [key]
  );

  return [value, set];
}
