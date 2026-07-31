export type DashboardQueryValue = string | number | boolean | null | undefined;

export type DashboardQuery = Record<string, DashboardQueryValue>;

/**
 * يبني رابط قائمة يحمل فلاتر لوحة التحكم، ويحذف القيم العامة بدل إضافتها
 * إلى العنوان. تمرير null في overrides يلغي الفلتر الأساسي المقابل.
 */
export function buildFilteredListHref(
  pathname: "/goals" | "/tasks",
  filters: DashboardQuery,
  overrides: DashboardQuery = {},
): string {
  const params = new URLSearchParams();
  const merged = { ...filters, ...overrides };

  Object.entries(merged).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "" || value === "all" || value === false) {
      return;
    }
    params.set(key, String(value));
  });

  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}
