import { todayIsoDate } from './dates.js';
// Membership status is derived from expiry_date, except 'inactive' which is
// an explicit staff action (deactivation) that always wins until reactivated.
export function computeMemberStatus(expiryDate, currentStatus) {
  if (currentStatus === 'inactive') return 'inactive';
  if (!expiryDate) return 'active';
  const today = todayIsoDate();
  return expiryDate < today ? 'expired' : 'active';
}
