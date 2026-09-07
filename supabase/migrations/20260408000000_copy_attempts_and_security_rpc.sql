-- ============================================================================
-- Migration: Add copy_attempts tracking and atomic security incident RPC
-- Date: 2026-04-08
-- ============================================================================

-- 1. Add copy_attempts column to document_analytics
ALTER TABLE public.document_analytics
ADD COLUMN IF NOT EXISTS copy_attempts INTEGER DEFAULT 0;

-- 2. Allow security_events user_id to be nullable for token/grant-based viewer incidents
ALTER TABLE public.security_events
ALTER COLUMN user_id DROP NOT NULL;

-- 3. Atomic RPC to increment copy count on a viewing session
CREATE OR REPLACE FUNCTION public.increment_copy_count(p_session_id TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE public.document_analytics
  SET copy_attempts = COALESCE(copy_attempts, 0) + 1,
      updated_at = timezone('utc', now())
  WHERE session_id = p_session_id;
END;
$$;

-- 4. Atomic RPC to record a security incident and update session counters
CREATE OR REPLACE FUNCTION public.record_security_incident(
  p_document_id UUID,
  p_session_id TEXT,
  p_event_type TEXT,
  p_recipient_email TEXT DEFAULT NULL,
  p_platform TEXT DEFAULT 'unknown',
  p_blocked BOOLEAN DEFAULT true,
  p_meta JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_event_id UUID;
  v_viewer_id UUID := auth.uid();
BEGIN
  -- 1. Insert into security_events
  INSERT INTO public.security_events (
    document_id,
    user_id,
    event_type,
    severity,
    meta,
    created_at
  ) VALUES (
    p_document_id,
    v_viewer_id,
    p_event_type,
    CASE 
      WHEN p_event_type IN ('screenshot', 'screen_recording') THEN 'critical'
      WHEN p_event_type IN ('copy', 'copy_attempt') THEN 'warning'
      ELSE 'info'
    END,
    jsonb_build_object(
      'session_id', p_session_id,
      'recipient_email', p_recipient_email,
      'platform', p_platform,
      'blocked', p_blocked
    ) || COALESCE(p_meta, '{}'::jsonb),
    timezone('utc', now())
  ) RETURNING id INTO v_event_id;

  -- 2. Increment corresponding counter in document_analytics if session exists
  IF p_session_id IS NOT NULL AND p_session_id <> '' THEN
    IF p_event_type = 'screenshot' THEN
      UPDATE public.document_analytics
      SET screenshot_attempts = COALESCE(screenshot_attempts, 0) + 1,
          updated_at = timezone('utc', now())
      WHERE session_id = p_session_id;
    ELSIF p_event_type IN ('copy', 'copy_attempt') THEN
      UPDATE public.document_analytics
      SET copy_attempts = COALESCE(copy_attempts, 0) + 1,
          updated_at = timezone('utc', now())
      WHERE session_id = p_session_id;
    ELSIF p_event_type = 'screen_recording' THEN
      UPDATE public.document_analytics
      SET recording_detected = true,
          updated_at = timezone('utc', now())
      WHERE session_id = p_session_id;
    END IF;
  END IF;

  RETURN jsonb_build_object('success', true, 'event_id', v_event_id);
END;
$$;
