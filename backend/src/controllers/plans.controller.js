import { supabase } from '../config/supabase.js';
import {
  normalizeRequiredText,
  parseMoney,
  parsePositiveInteger,
  requireAllowedValue,
  requireFields,
  ValidationError,
} from '../utils/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { logActivity } from '../services/activityLogger.js';

const PLAN_STATUSES = ['active', 'inactive'];
// Ten years: long enough for any real plan, short enough that the end date
// of a renewal is always a valid calendar date.
const MAX_PLAN_DURATION_DAYS = 3650;

const parseDuration = (value) => parsePositiveInteger(value, 'durationDays', { max: MAX_PLAN_DURATION_DAYS });

export const listPlans = asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('membership_plans')
    .select('*')
    .eq('gym_id', req.gymId)
    .order('price', { ascending: true });
  if (error) throw error;
  res.json({ plans: data });
});

export const createPlan = asyncHandler(async (req, res) => {
  requireFields(req.body, ['name', 'durationDays', 'price']);
  const name = normalizeRequiredText(req.body.name, 'name');
  const durationDays = parseDuration(req.body.durationDays);
  const price = parseMoney(req.body.price, 'price');
  const status = requireAllowedValue(req.body.status, 'status', PLAN_STATUSES, { optional: true }) || 'active';

  const { data, error } = await supabase
    .from('membership_plans')
    .insert({ gym_id: req.gymId, name, duration_days: durationDays, price, status })
    .select()
    .single();
  if (error) throw error;

  await logActivity({ gymId: req.gymId, userId: req.auth.id, action: `Created membership plan ${name}`, relatedTable: 'membership_plans', relatedId: data.id });
  res.status(201).json({ plan: data });
});

export const updatePlan = asyncHandler(async (req, res) => {
  const { name, durationDays, price, status } = req.body;
  // Same rules as createPlan; without them a negative price or a 0-day
  // duration reached the database check constraint and surfaced as a 500.
  const update = {};
  if (name !== undefined) update.name = normalizeRequiredText(name, 'name');
  if (durationDays !== undefined) update.duration_days = parseDuration(durationDays);
  if (price !== undefined) update.price = parseMoney(price, 'price');
  if (status !== undefined) update.status = requireAllowedValue(status, 'status', PLAN_STATUSES);
  if (Object.keys(update).length === 0) {
    throw new ValidationError('At least one plan field must be provided');
  }

  const { data, error } = await supabase
    .from('membership_plans')
    .update(update)
    .eq('id', req.params.id)
    .eq('gym_id', req.gymId)
    .select()
    .maybeSingle();
  if (error) throw error;
  if (!data) return res.status(404).json({ error: 'Plan not found' });

  await logActivity({ gymId: req.gymId, userId: req.auth.id, action: `Updated membership plan ${data.name}`, relatedTable: 'membership_plans', relatedId: data.id });
  res.json({ plan: data });
});
