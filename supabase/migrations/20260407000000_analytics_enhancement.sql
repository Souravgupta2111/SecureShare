-- ============================================================================
-- SECURESHARE: Enhanced Analytics & View Duration Tracking
--
-- 1. Adds `access_method` column to `document_analytics` to track HOW the file was opened
--    ('shared_with_me', 'invite_link', 'owner_preview', 'direct').
-- 2. Adds secure heartbeat RPC `record_view_heartbeat` to reliably persist view durations
--    in seconds even during backgrounding or network transitions.
-- 3. Updates RLS policies so owners and viewers can both record and sync sessions.
-- ============================================================================

-- 1. Add access_method column if not exists
ALTER TABLE public.document_analytics
  ADD COLUMN IF NOT EXISTS access_method TEXT DEFAULT 'direct';

-- 2. Update RLS UPDATE policy for document_analytics
DROP POLICY IF EXISTS "Viewers update own analytics session" ON public.document_analytics;
CREATE POLICY "Viewers update own analytics session"
  ON public.document_analytics FOR UPDATE
  USING (
    LOWER(viewer_email) = LOWER(auth.jwt() ->> 'email')
    OR public.is_document_owner(document_id)
  )
  WITH CHECK (
    LOWER(viewer_email) = LOWER(auth.jwt() ->> 'email')
    OR public.is_document_owner(document_id)
  );

-- 3. Secure Heartbeat RPC Function
-- Updates duration_seconds and updated_at for an active view session.
CREATE OR REPLACE FUNCTION public.record_view_heartbeat(
  p_session_id TEXT,
  p_duration_seconds INTEGER,
  p_pages_viewed INTEGER DEFAULT 1
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.document_analytics
  SET
    duration_seconds = GREATEST(duration_seconds, p_duration_seconds),
    pages_viewed = GREATEST(pages_viewed, p_pages_viewed),
    updated_at = timezone('utc', now())
  WHERE session_id = p_session_id;

  RETURN FOUND;
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_view_heartbeat(TEXT, INTEGER, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_view_heartbeat(TEXT, INTEGER, INTEGER) TO anon;

-- 4. Index for fast analytics queries
CREATE INDEX IF NOT EXISTS idx_doc_analytics_view_start ON public.document_analytics(document_id, view_start DESC);
