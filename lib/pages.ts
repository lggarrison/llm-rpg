// Each query starts strictly after the last row. The count is for the
// remaining rows, even when Supabase caps the returned page below our limit.
type Page = { data: unknown[] | null; count: number | null; error: unknown };

export async function allRows<T>(read: (after: T | undefined) => PromiseLike<Page>) {
  const rows: T[] = [];
  for (;;) {
    const { data, error, count } = await read(rows.at(-1));
    if (error) throw error;
    if (!data || count === null) throw new Error("Missing page data");
    rows.push(...(data as T[]));
    if (data.length === count) return rows;
    if (!data.length || data.length > count) throw new Error("Inconsistent page data");
  }
}
