// One safe builder for PostgREST `.or()` customer searches. Characters that change the filter
// grammar (`,` `(` `)` `"` `\`) and wildcard/control characters (`%` `*`) become spaces, so a
// search box can only ever match text, never add filters of its own.

const MAX_TERM_LENGTH = 100;

export function searchTerm(q) {
  return String(q || "").replace(/[%,()*"\\]/g, " ").trim().slice(0, MAX_TERM_LENGTH);
}

/**
 * Customer search over name and email (plus any `extraColumns`), and phone by its digits
 * (so "(518) 555" finds "5185550100"). Returns the `.or()` string, or null for an empty search.
 */
export function customerSearchFilter(q, extraColumns = []) {
  const safe = searchTerm(q);
  if (!safe) return null;
  const digits = safe.replace(/\D/g, "");
  const parts = ["full_name", "email", ...extraColumns].map((col) => `${col}.ilike.%${safe}%`);
  if (digits.length >= 3) parts.push(`phone.ilike.%${digits.split("").join("%")}%`);
  return parts.join(",");
}
