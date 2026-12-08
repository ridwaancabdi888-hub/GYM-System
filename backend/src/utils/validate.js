import { isIsoDate } from './dates.js';

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
  }
}

export function requireFields(body, fields) {
  const missing = fields.filter((f) => {
    const v = body[f];
    return v === undefined || v === null || v === '';
  });
  if (missing.length) {
    throw new ValidationError(`Missing required field(s): ${missing.join(', ')}`);
  }
}

export function normalizeRequiredText(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError(`${field} must be non-empty text`);
  }
  return value.trim();
}

export function normalizeOptionalText(value, field) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new ValidationError(`${field} must be text`);
  }
  return value.trim() || null;
}

export function requireAllowedValue(value, field, allowed, { optional = false } = {}) {
  if (optional && (value === undefined || value === null || value === '')) return value;
  if (!allowed.includes(value)) {
    throw new ValidationError(`${field} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// numeric(10,2) columns (prices, payments) hold at most this much.
export const MAX_MONEY_AMOUNT = 99999999.99;

function toNumber(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value.trim());
  // Booleans, arrays and objects are never valid numbers here, even though
  // Number(true) === 1 and Number([5]) === 5.
  return NaN;
}

// Parses a money amount sent as a number or numeric string. Rejects
// anything the numeric(10,2) column would refuse (a 500 for the user) or
// silently round, so the stored amount is exactly what staff typed.
export function parseMoney(value, field, { allowZero = true } = {}) {
  const amount = toNumber(value);
  if (!Number.isFinite(amount)) throw new ValidationError(`${field} must be a number`);
  if (amount < 0) throw new ValidationError(`${field} must be zero or positive`);
  if (!allowZero && amount === 0) throw new ValidationError(`${field} must be greater than zero`);
  if (amount > MAX_MONEY_AMOUNT) throw new ValidationError(`${field} must be at most ${MAX_MONEY_AMOUNT}`);
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) {
    throw new ValidationError(`${field} must have at most 2 decimal places`);
  }
  return amount;
}

export function parsePositiveInteger(value, field, { max = Number.MAX_SAFE_INTEGER } = {}) {
  const number = toNumber(value);
  if (!Number.isInteger(number) || number < 1) throw new ValidationError(`${field} must be a whole number of at least 1`);
  if (number > max) throw new ValidationError(`${field} must be at most ${max}`);
  return number;
}

// Optional "YYYY-MM-DD" date: omitted/blank → undefined, otherwise it must
// be a real calendar date (2026-02-30 is rejected instead of becoming a 500).
export function parseOptionalIsoDate(value, field) {
  if (value === undefined || value === null || value === '') return undefined;
  if (!isIsoDate(value)) throw new ValidationError(`${field} must be a valid date (YYYY-MM-DD)`);
  return value;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Optional record id used as a filter (?memberId=…): omitted/blank →
// undefined, otherwise it must be a UUID. Postgres rejects anything else
// with an error that used to surface as a 500.
export function parseOptionalUuid(value, field) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !UUID.test(value)) throw new ValidationError(`${field} must be a valid id`);
  return value;
}

// List endpoints: page >= 1 and 1 <= pageSize <= maxPageSize. Bad values
// fall back to the defaults instead of producing a NaN range query.
export function parsePagination({ page, pageSize } = {}, { defaultPageSize = 20, maxPageSize = 100 } = {}) {
  const pageNumber = Number(page);
  const size = Number(pageSize);
  return {
    page: Number.isInteger(pageNumber) && pageNumber >= 1 ? pageNumber : 1,
    pageSize: Number.isInteger(size) && size >= 1 ? Math.min(size, maxPageSize) : defaultPageSize,
  };
}
