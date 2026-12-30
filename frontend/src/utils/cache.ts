/**
 * Data of pages that were open before, shown at once while the page loads it again.
 * It lives in memory only and is cleared on sign-out.
 */
const cache = new Map<string, unknown>();

export const recall = <T>(key: string): T | null => (cache.get(key) as T | undefined) ?? null;

export const remember = <T>(key: string, value: T): T => {
  cache.set(key, value);
  return value;
};

export const forgetAll = (): void => cache.clear();
