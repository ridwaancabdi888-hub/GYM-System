import { supabase } from '../config/supabase.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { addDaysToIsoDate } from '../utils/dates.js';
import { parseOptionalIsoDate, parseOptionalUuid, parsePagination } from '../utils/validate.js';

export const listActivityLogs = asyncHandler(async (req, res) => {
  const userId = parseOptionalUuid(req.query.userId, 'userId');
  const date = parseOptionalIsoDate(req.query.date, 'date');
  const { page, pageSize } = parsePagination(req.query, { defaultPageSize: 30 });

  let query = supabase
    .from('activity_logs')
    .select('*, users(full_name, title)', { count: 'exact' })
    .eq('gym_id', req.gymId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: true });

  if (userId) query = query.eq('user_id', userId);
  // Whole day, up to (not including) midnight of the next day. The old
  // "<= 23:59:59" bound left out entries from the last second of the day.
  if (date) query = query.gte('created_at', `${date}T00:00:00`).lt('created_at', `${addDaysToIsoDate(date, 1)}T00:00:00`);

  const from = (page - 1) * pageSize;
  query = query.range(from, from + pageSize - 1);

  const { data, error, count } = await query;
  if (error) throw error;
  res.json({ activityLogs: data, total: count, page, pageSize });
});
