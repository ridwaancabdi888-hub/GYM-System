import { supabase } from '../config/supabase.js';
import { normalizeRequiredText, parseOptionalUuid, requireAllowedValue, ValidationError } from '../utils/validate.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { logActivity } from '../services/activityLogger.js';

// announcement_status enum in database/schema.sql.
export const ANNOUNCEMENT_STATUSES = ['published', 'draft'];
export const TITLE_MAX = 200;
export const MESSAGE_MAX = 10000;

function text(value, field, max) {
  const trimmed = normalizeRequiredText(value, field);
  if (trimmed.length > max) throw new ValidationError(`${field} must be at most ${max} characters`);
  return trimmed;
}

// Builds the insert/update row from the editable fields only. Whitespace-only
// titles or messages are refused (members would see a blank announcement), and
// an unknown status is a 400 instead of a database enum error (a 500).
export function parseAnnouncementInput(body = {}, { partial = false } = {}) {
  const row = {};
  if (!partial || body.title !== undefined) row.title = text(body.title, 'title', TITLE_MAX);
  if (!partial || body.message !== undefined) row.message = text(body.message, 'message', MESSAGE_MAX);
  if (body.status !== undefined && body.status !== null && body.status !== '') {
    row.status = requireAllowedValue(body.status, 'status', ANNOUNCEMENT_STATUSES);
  } else if (!partial) {
    row.status = 'published';
  }
  if (partial && Object.keys(row).length === 0) {
    throw new ValidationError('Send at least one of: title, message, status');
  }
  return row;
}

// A malformed id cannot match any announcement; Postgres would reject it with
// an error that surfaced as a 500.
function announcementId(req) {
  return parseOptionalUuid(req.params.id, 'id');
}

export const listAnnouncements = asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('announcements')
    .select('*')
    .eq('gym_id', req.gymId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  res.json({ announcements: data });
});

export const createAnnouncement = asyncHandler(async (req, res) => {
  const row = parseAnnouncementInput(req.body);

  const { data, error } = await supabase
    .from('announcements')
    .insert({ gym_id: req.gymId, ...row, created_by: req.auth.id })
    .select()
    .single();
  if (error) throw error;

  const verb = data.status === 'draft' ? 'Saved draft announcement' : 'Published announcement';
  await logActivity({ gymId: req.gymId, userId: req.auth.id, action: `${verb} "${data.title}"`, relatedTable: 'announcements', relatedId: data.id });
  res.status(201).json({ announcement: data });
});

export const updateAnnouncement = asyncHandler(async (req, res) => {
  const id = announcementId(req);
  if (!id) return res.status(404).json({ error: 'Announcement not found' });
  const row = parseAnnouncementInput(req.body, { partial: true });

  // announcements has no updated_at trigger (unlike gyms, users, plans and
  // members), so set it here or edits keep the creation time.
  const { data, error } = await supabase
    .from('announcements')
    .update({ ...row, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('gym_id', req.gymId)
    .select()
    .maybeSingle();
  if (error) throw error;
  if (!data) return res.status(404).json({ error: 'Announcement not found' });
  res.json({ announcement: data });
});

export const deleteAnnouncement = asyncHandler(async (req, res) => {
  const id = announcementId(req);
  if (!id) return res.status(404).json({ error: 'Announcement not found' });

  const { data, error } = await supabase
    .from('announcements')
    .delete()
    .eq('id', id)
    .eq('gym_id', req.gymId)
    .select('id');
  if (error) throw error;
  // Already deleted (another tab, another staff member) or another gym's id.
  if (!data || data.length === 0) return res.status(404).json({ error: 'Announcement not found' });
  res.json({ success: true });
});
