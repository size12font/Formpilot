export function patchFirst<T>(
  items: T[],
  fallback: T,
  patch: Partial<T>
): T[] {
  const [primary = fallback, ...remainder] = items;
  return [{ ...primary, ...patch }, ...remainder];
}
