/**
 * Adds `value` to the list kept under `key`, creating the list on first use. In place: building a group by copying the list on
 * every row (`m.set(k, [...(m.get(k) ?? []), v])`) costs a copy of the whole group per row, which on years of daily prices or
 * thousands of bank lines is millions of copies.
 */
export function pushTo<K, V>(m: Map<K, V[]>, key: K, value: V): void {
  const list = m.get(key);
  if (list) list.push(value);
  else m.set(key, [value]);
}
