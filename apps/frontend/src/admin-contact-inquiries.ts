export type ContactEnquirySortOrder = "newest" | "oldest";

export function formatContactEnquiryCount(count: number) {
  return `${count} contact ${count === 1 ? "enquiry" : "enquiries"}`;
}

export function buildContactEnquiriesQuery(input: {
  status: string;
  search: string;
  page: number;
  sort: ContactEnquirySortOrder;
}) {
  return new URLSearchParams({
    ...(input.status === "ALL" ? {} : { status: input.status }),
    ...(input.search.trim() ? { search: input.search.trim() } : {}),
    page: String(input.page),
    limit: "8",
    sort: input.sort,
  });
}

export function selectVisibleContactEnquiries(visibleIds: readonly string[], selected: boolean) {
  return selected ? new Set(visibleIds) : new Set<string>();
}

export function toggleVisibleContactEnquiry(
  currentSelection: ReadonlySet<string>,
  visibleIds: readonly string[],
  targetId: string,
  selected: boolean,
) {
  const visible = new Set(visibleIds);
  const nextSelection = new Set([...currentSelection].filter(id => visible.has(id)));
  if (!visible.has(targetId)) return nextSelection;
  if (selected) nextSelection.add(targetId);
  else nextSelection.delete(targetId);
  return nextSelection;
}

export function getVisibleContactEnquirySelection(visibleIds: readonly string[], selectedIds: ReadonlySet<string>) {
  const selectedCount = visibleIds.reduce((count, id) => count + Number(selectedIds.has(id)), 0);
  return {
    selectedCount,
    allSelected: visibleIds.length > 0 && selectedCount === visibleIds.length,
    partiallySelected: selectedCount > 0 && selectedCount < visibleIds.length,
  };
}

export function formatContactEnquiryDate(value: string | null | undefined) {
  if (!value?.trim()) return "Date unavailable";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
