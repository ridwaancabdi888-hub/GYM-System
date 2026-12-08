import { ValidationError } from './validate.js';

export const MAX_SEARCH_LENGTH = 100;

// Characters that have a meaning inside a PostgREST filter such as
// `or=(full_name.ilike.%x%,phone.ilike.%x%)`: a "," starts a new condition,
// "(" / ")" open and close groups, "." and ":" separate operators, and '"' /
// "\" quote and escape. Typed as-is they break the filter (a search for
// "Hassan, Farah" or "(061)" became a 500). Each one is replaced with "_",
// the ILIKE single-character wildcard, so it still matches that same
// character in the stored value.
const POSTGREST_RESERVED = /[,.:()"\\]/g;

// Normalises the `search` query parameter: trims it, collapses inner
// whitespace and caps its length. Returns '' when there is nothing to search
// for. Rejects repeated parameters (?search=a&search=b), which Express turns
// into an array.
export function normalizeSearchTerm(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new ValidationError('search must be text');
  return value.trim().replace(/\s+/g, ' ').slice(0, MAX_SEARCH_LENGTH).trim();
}

// Builds a case-insensitive "contains" filter over the given columns for
// supabase-js `.or()`. Returns null when the search is blank.
export function buildIlikeSearchFilter(value, columns) {
  const term = normalizeSearchTerm(value);
  if (!term) return null;
  const pattern = `%${term.replace(POSTGREST_RESERVED, '_')}%`;
  return columns.map((column) => `${column}.ilike.${pattern}`).join(',');
}

const MEMBER_SEARCH_COLUMNS = ['full_name', 'member_code', 'phone'];

// Member search by name, member ID or phone, used by the members list and
// the attendance / payments member lookups.
export function memberSearchFilter(value) {
  return buildIlikeSearchFilter(value, MEMBER_SEARCH_COLUMNS);
}
