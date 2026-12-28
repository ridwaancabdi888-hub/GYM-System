// The gyms run on East Africa Time, and the API files check-ins under the
// gym's local day (backend/src/utils/dates.js). Asking for "today" in UTC
// showed the previous day's list between midnight and 03:00.
export const GYM_TIME_ZONE = 'Africa/Mogadishu';

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: GYM_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

export function gymTodayIsoDate(now = new Date()) {
  return formatter.format(now);
}
