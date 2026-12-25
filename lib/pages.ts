// Supabase can cap a response below the requested page size. Stop at the
// reported total, not the first short page. Callers supply a stable order.
type Page = { data: unknown[] | null; count: number | null; error: unknown };

export async function allRows<T>(read: (from: number, to: number) => PromiseLike<Page>) {
  const rows: T[] = [];
  for (;;) {
    const { data, error, count } = await read(rows.length, rows.length + 499);
    if (error) throw error;
    if (!data || count === null) throw new Error("Missing page data");
    rows.push(...(data as T[]));
    if (rows.length === count) return rows;
    if (!data.length || rows.length > count) throw new Error("Inconsistent page data");
  }
}
