BEGIN;

-- ==============================================================================
-- SwimLog Duo: Coach-Athlete Pair Management & Shared Competitions Migration
-- Target: Supabase PostgreSQL
-- Date: 2026-11-30
-- Description:
--   1. coach_athlete_pairs (1:1 active pair constraint, soft unpairing via dissolved_at)
--   2. pair_invitations (One-time, 24h TTL, SHA-256 hashed, max 1 active per coach)
--   3. pair_invitation_attempts (Server-side brute-force rate limiting for code redemption)
--   4. competitions (Pair-scoped shared competitions, soft-delete only, optimistic locking)
--   5. competition_history (Immutable audit trail for competitions updates)
--   6. Explicit table/function GRANT & REVOKE + strict RLS (no using(true)/with check(true))
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ------------------------------------------------------------------------------
-- 1. Table: coach_athlete_pairs
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coach_athlete_pairs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  athlete_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  dissolved_at TIMESTAMPTZ DEFAULT NULL,
  CONSTRAINT check_different_users CHECK (coach_id <> athlete_id)
);

-- Ensure 1:1 active relationship: a coach or athlete can only belong to one active pair at a time
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_coach
  ON public.coach_athlete_pairs (coach_id)
  WHERE dissolved_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_athlete
  ON public.coach_athlete_pairs (athlete_id)
  WHERE dissolved_at IS NULL;

-- Least-privilege table grants: no anon/PUBLIC access, SELECT-only for authenticated
REVOKE ALL ON TABLE public.coach_athlete_pairs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.coach_athlete_pairs TO authenticated;

ALTER TABLE public.coach_athlete_pairs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pairs_select_policy" ON public.coach_athlete_pairs;
CREATE POLICY "pairs_select_policy"
  ON public.coach_athlete_pairs
  FOR SELECT TO authenticated
  USING (auth.uid() = coach_id OR auth.uid() = athlete_id);

-- Direct client INSERT / UPDATE / DELETE are blocked (must go through Security Definer RPCs)
DROP POLICY IF EXISTS "pairs_block_client_insert" ON public.coach_athlete_pairs;
CREATE POLICY "pairs_block_client_insert"
  ON public.coach_athlete_pairs
  FOR INSERT TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS "pairs_block_client_update" ON public.coach_athlete_pairs;
CREATE POLICY "pairs_block_client_update"
  ON public.coach_athlete_pairs
  FOR UPDATE TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "pairs_block_client_delete" ON public.coach_athlete_pairs;
CREATE POLICY "pairs_block_client_delete"
  ON public.coach_athlete_pairs
  FOR DELETE TO authenticated
  USING (false);

-- ------------------------------------------------------------------------------
-- 2. Table: pair_invitations (No plaintext code stored; at most 1 active per coach)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pair_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ DEFAULT NULL,
  revoked_at TIMESTAMPTZ DEFAULT NULL,
  athlete_id UUID REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- DB-level guarantee: at most 1 unconsumed, non-revoked invitation per coach
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_invitation_per_coach
  ON public.pair_invitations (coach_id)
  WHERE used_at IS NULL AND revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_pair_invitations_coach_active
  ON public.pair_invitations (coach_id, expires_at)
  WHERE used_at IS NULL AND revoked_at IS NULL;

-- Least-privilege table grants: no anon/PUBLIC access, SELECT-only for authenticated
REVOKE ALL ON TABLE public.pair_invitations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.pair_invitations TO authenticated;

ALTER TABLE public.pair_invitations ENABLE ROW LEVEL SECURITY;

-- Coach can view their own invitations metadata (no plaintext code exists in table)
DROP POLICY IF EXISTS "invitations_coach_select" ON public.pair_invitations;
CREATE POLICY "invitations_coach_select"
  ON public.pair_invitations
  FOR SELECT TO authenticated
  USING (auth.uid() = coach_id);

DROP POLICY IF EXISTS "invitations_block_client_insert" ON public.pair_invitations;
CREATE POLICY "invitations_block_client_insert"
  ON public.pair_invitations
  FOR INSERT TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS "invitations_block_client_update" ON public.pair_invitations;
CREATE POLICY "invitations_block_client_update"
  ON public.pair_invitations
  FOR UPDATE TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "invitations_block_client_delete" ON public.pair_invitations;
CREATE POLICY "invitations_block_client_delete"
  ON public.pair_invitations
  FOR DELETE TO authenticated
  USING (false);

-- ------------------------------------------------------------------------------
-- 3. Table: pair_invitation_attempts (Internal rate-limit state; no direct client access)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pair_invitation_attempts (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  failed_count INTEGER NOT NULL DEFAULT 0,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ DEFAULT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.pair_invitation_attempts FROM PUBLIC, anon, authenticated;

ALTER TABLE public.pair_invitation_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "attempts_block_select" ON public.pair_invitation_attempts;
CREATE POLICY "attempts_block_select"
  ON public.pair_invitation_attempts
  FOR SELECT TO authenticated
  USING (false);

DROP POLICY IF EXISTS "attempts_block_insert" ON public.pair_invitation_attempts;
CREATE POLICY "attempts_block_insert"
  ON public.pair_invitation_attempts
  FOR INSERT TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS "attempts_block_update" ON public.pair_invitation_attempts;
CREATE POLICY "attempts_block_update"
  ON public.pair_invitation_attempts
  FOR UPDATE TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "attempts_block_delete" ON public.pair_invitation_attempts;
CREATE POLICY "attempts_block_delete"
  ON public.pair_invitation_attempts
  FOR DELETE TO authenticated
  USING (false);

-- ------------------------------------------------------------------------------
-- 4. Table: competitions (Logical deletion via is_deleted = true only)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.competitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pair_id UUID NOT NULL REFERENCES public.coach_athlete_pairs(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  event_date DATE NOT NULL,
  end_date DATE DEFAULT NULL,
  note TEXT NOT NULL DEFAULT '',
  is_deleted BOOLEAN NOT NULL DEFAULT false,
  revision INTEGER NOT NULL DEFAULT 1,
  expected_revision INTEGER DEFAULT NULL,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES auth.users(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT check_competition_name_not_empty CHECK (char_length(btrim(name)) > 0),
  CONSTRAINT check_competition_end_date CHECK (end_date IS NULL OR end_date >= event_date)
);

CREATE INDEX IF NOT EXISTS idx_competitions_pair_date
  ON public.competitions (pair_id, event_date)
  WHERE is_deleted = false;

-- Least-privilege table grants: no anon/PUBLIC access; authenticated has SELECT/INSERT/UPDATE only (NO DELETE)
REVOKE ALL ON TABLE public.competitions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.competitions TO authenticated;

ALTER TABLE public.competitions ENABLE ROW LEVEL SECURITY;

-- SELECT: Active pair members only (dissolved pairs lose access without deleting rows)
DROP POLICY IF EXISTS "competitions_select_policy" ON public.competitions;
CREATE POLICY "competitions_select_policy"
  ON public.competitions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.coach_athlete_pairs p
      WHERE p.id = competitions.pair_id
        AND p.dissolved_at IS NULL
        AND (p.coach_id = auth.uid() OR p.athlete_id = auth.uid())
    )
  );

-- INSERT: Active pair member only, created_by must match caller
DROP POLICY IF EXISTS "competitions_insert_policy" ON public.competitions;
CREATE POLICY "competitions_insert_policy"
  ON public.competitions
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.coach_athlete_pairs p
      WHERE p.id = competitions.pair_id
        AND p.dissolved_at IS NULL
        AND (p.coach_id = auth.uid() OR p.athlete_id = auth.uid())
    )
  );

-- UPDATE: Active pair member only (includes soft-delete via is_deleted = true)
DROP POLICY IF EXISTS "competitions_update_policy" ON public.competitions;
CREATE POLICY "competitions_update_policy"
  ON public.competitions
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.coach_athlete_pairs p
      WHERE p.id = competitions.pair_id
        AND p.dissolved_at IS NULL
        AND (p.coach_id = auth.uid() OR p.athlete_id = auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.coach_athlete_pairs p
      WHERE p.id = competitions.pair_id
        AND p.dissolved_at IS NULL
        AND (p.coach_id = auth.uid() OR p.athlete_id = auth.uid())
    )
  );

-- DELETE: Physical DELETE from clients is unconditionally prohibited (soft-delete via is_deleted = true)
DROP POLICY IF EXISTS "competitions_delete_policy" ON public.competitions;
DROP POLICY IF EXISTS "competitions_block_client_delete" ON public.competitions;
CREATE POLICY "competitions_block_client_delete"
  ON public.competitions
  FOR DELETE TO authenticated
  USING (false);

-- ------------------------------------------------------------------------------
-- 5. Table: competition_history (Immutable competition update history)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.competition_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE RESTRICT,
  pair_id UUID NOT NULL REFERENCES public.coach_athlete_pairs(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL,
  old_data JSONB NOT NULL,
  changed_by UUID REFERENCES auth.users(id) ON DELETE RESTRICT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_competition_history_comp_rev
  ON public.competition_history (competition_id, revision DESC);

REVOKE ALL ON TABLE public.competition_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.competition_history TO authenticated;

ALTER TABLE public.competition_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "competition_history_select_policy" ON public.competition_history;
CREATE POLICY "competition_history_select_policy"
  ON public.competition_history
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.coach_athlete_pairs p
      WHERE p.id = competition_history.pair_id
        AND p.dissolved_at IS NULL
        AND (p.coach_id = auth.uid() OR p.athlete_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "competition_history_block_insert" ON public.competition_history;
CREATE POLICY "competition_history_block_insert"
  ON public.competition_history
  FOR INSERT TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS "competition_history_block_update" ON public.competition_history;
CREATE POLICY "competition_history_block_update"
  ON public.competition_history
  FOR UPDATE TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "competition_history_block_delete" ON public.competition_history;
CREATE POLICY "competition_history_block_delete"
  ON public.competition_history
  FOR DELETE TO authenticated
  USING (false);

-- ------------------------------------------------------------------------------
-- 6. Trigger: Competitions Revision, Immutability & Audit History
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.stamp_competitions_revision()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'UNAUTHENTICATED: login required';
    END IF;
    NEW.name := btrim(NEW.name);
    IF char_length(NEW.name) = 0 THEN
      RAISE EXCEPTION 'INVALID_COMPETITION_NAME: name cannot be empty';
    END IF;
    NEW.note := COALESCE(btrim(NEW.note), '');
    NEW.revision := 1;
    NEW.created_at := now();
    NEW.updated_at := now();
    NEW.created_by := auth.uid();
    NEW.updated_by := auth.uid();
    NEW.expected_revision := NULL;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'UNAUTHENTICATED: login required';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'FORBIDDEN: id cannot be modified';
    END IF;
    IF NEW.pair_id IS DISTINCT FROM OLD.pair_id THEN
      RAISE EXCEPTION 'FORBIDDEN: pair_id cannot be modified';
    END IF;
    IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'FORBIDDEN: created_by cannot be modified';
    END IF;

    IF NEW.expected_revision IS NULL THEN
      RAISE EXCEPTION 'EXPECTED_REVISION_REQUIRED: expected_revision is required for updating competitions';
    END IF;

    IF NEW.expected_revision <> OLD.revision THEN
      RAISE EXCEPTION 'REVISION_CONFLICT: server_revision=%', OLD.revision
        USING ERRCODE = 'PT409',
              DETAIL = json_build_object(
                'table', 'competitions',
                'id', OLD.id,
                'server_revision', OLD.revision
              )::text;
    END IF;

    NEW.name := btrim(NEW.name);
    IF char_length(NEW.name) = 0 THEN
      RAISE EXCEPTION 'INVALID_COMPETITION_NAME: name cannot be empty';
    END IF;
    NEW.note := COALESCE(btrim(NEW.note), '');
    NEW.revision := OLD.revision + 1;
    NEW.expected_revision := NULL;
    NEW.updated_at := now();
    NEW.updated_by := auth.uid();
    NEW.id := OLD.id;
    NEW.created_by := OLD.created_by;
    NEW.created_at := OLD.created_at;
    NEW.pair_id := OLD.pair_id;

    -- Record immutable audit history solely in dedicated competition_history table
    -- (avoids any dependency or unknown constraint mismatch with legacy record_history)
    INSERT INTO public.competition_history (
      competition_id, pair_id, revision, old_data, changed_by, changed_at
    )
    VALUES (
      OLD.id, OLD.pair_id, NEW.revision, to_jsonb(OLD), auth.uid(), now()
    );

    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, auth;

REVOKE ALL ON FUNCTION public.stamp_competitions_revision() FROM PUBLIC;

DROP TRIGGER IF EXISTS trigger_stamp_competitions ON public.competitions;
CREATE TRIGGER trigger_stamp_competitions
  BEFORE INSERT OR UPDATE ON public.competitions
  FOR EACH ROW
  EXECUTE FUNCTION public.stamp_competitions_revision();

-- ------------------------------------------------------------------------------
-- 7. RPC Functions (Security Definer with Fixed Search Path & Explicit Grants)
-- ------------------------------------------------------------------------------

-- RPC: create_pair_invitation
-- Uses FOR UPDATE row lock on caller's profiles row + partial unique index on
-- pair_invitations so concurrent calls by the same coach always result in 1 active code.
CREATE OR REPLACE FUNCTION public.create_pair_invitation(
  p_expires_hours INT DEFAULT 24
)
RETURNS JSONB AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT;
  v_alphabet CONSTANT TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes BYTEA;
  v_code_clean TEXT := '';
  v_idx INT;
  v_code_hash TEXT;
  v_inv_id UUID;
  v_hours INT;
  v_expires TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: login required';
  END IF;

  -- Lock coach profile row to serialize concurrent invitation issuances per coach
  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = v_uid
  FOR UPDATE;

  IF v_role IS DISTINCT FROM 'coach' THEN
    RAISE EXCEPTION 'COACH_ONLY: Only a coach can issue pair invitations';
  END IF;

  -- Ensure coach is not already in an active pair
  IF EXISTS (
    SELECT 1 FROM public.coach_athlete_pairs
    WHERE coach_id = v_uid AND dissolved_at IS NULL
  ) THEN
    RAISE EXCEPTION 'ALREADY_PAIRED: Coach is already paired with an athlete';
  END IF;

  v_hours := LEAST(GREATEST(COALESCE(p_expires_hours, 24), 1), 168);
  v_expires := now() + make_interval(hours => v_hours);

  -- Generate 8-char CSPRNG code using unambiguous 32-char alphabet (40 bits entropy)
  v_bytes := gen_random_bytes(8);
  FOR v_idx IN 0..7 LOOP
    v_code_clean := v_code_clean || substr(v_alphabet, (get_byte(v_bytes, v_idx) % 32) + 1, 1);
  END LOOP;

  v_code_hash := encode(digest(v_code_clean, 'sha256'), 'hex');

  -- Revoke any prior unconsumed invitation for this coach before inserting
  UPDATE public.pair_invitations
  SET revoked_at = now(),
      expires_at = LEAST(expires_at, now())
  WHERE coach_id = v_uid
    AND used_at IS NULL
    AND revoked_at IS NULL;

  INSERT INTO public.pair_invitations (coach_id, code_hash, expires_at)
  VALUES (v_uid, v_code_hash, v_expires)
  RETURNING id INTO v_inv_id;

  RETURN jsonb_build_object(
    'id', v_inv_id,
    'code', v_code_clean,
    'expires_at', v_expires
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, auth;

REVOKE ALL ON FUNCTION public.create_pair_invitation(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_pair_invitation(INT) TO authenticated;

-- RPC: cancel_pair_invitation
CREATE OR REPLACE FUNCTION public.cancel_pair_invitation(p_invitation_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: login required';
  END IF;

  SELECT role INTO v_role FROM public.profiles WHERE id = v_uid;
  IF v_role IS DISTINCT FROM 'coach' THEN
    RAISE EXCEPTION 'COACH_ONLY: Only a coach can cancel pair invitations';
  END IF;

  UPDATE public.pair_invitations
  SET revoked_at = now(),
      expires_at = LEAST(expires_at, now())
  WHERE id = p_invitation_id
    AND coach_id = v_uid
    AND used_at IS NULL
    AND revoked_at IS NULL;

  RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, auth;

REVOKE ALL ON FUNCTION public.cancel_pair_invitation(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_pair_invitation(UUID) TO authenticated;

-- RPC: redeem_pair_invitation
-- Enforces per-athlete rate limiting (max 5 failed attempts per 15m -> 15m lockout).
-- Returns structured JSONB on code/rate-limit rejection so failed_count commits cleanly
-- without being rolled back by RAISE EXCEPTION.
CREATE OR REPLACE FUNCTION public.redeem_pair_invitation(p_code TEXT)
RETURNS JSONB AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT;
  v_attempt public.pair_invitation_attempts%ROWTYPE;
  v_code_clean TEXT;
  v_code_hash TEXT;
  v_inv public.pair_invitations%ROWTYPE;
  v_initial_coach_id UUID;
  v_dummy INT;
  v_new_pair public.coach_athlete_pairs%ROWTYPE;
  v_max_attempts CONSTANT INT := 5;
  v_window INTERVAL := interval '15 minutes';
  v_lock_duration INTERVAL := interval '15 minutes';
  v_next_failed INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: login required';
  END IF;

  SELECT role INTO v_role FROM public.profiles WHERE id = v_uid;
  IF v_role IS DISTINCT FROM 'athlete' THEN
    RAISE EXCEPTION 'ATHLETE_ONLY: Only an athlete can accept a pair invitation';
  END IF;

  -- Lock athlete profile to serialize concurrent redemption attempts by the same athlete
  SELECT 1 INTO v_dummy FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ATHLETE_PROFILE_NOT_FOUND: Athlete profile does not exist';
  END IF;

  -- Ensure athlete is not already in an active pair (re-verified under athlete profile lock)
  IF EXISTS (
    SELECT 1 FROM public.coach_athlete_pairs
    WHERE athlete_id = v_uid AND dissolved_at IS NULL
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'ALREADY_PAIRED');
  END IF;

  -- Serialize and check per-user rate limit
  INSERT INTO public.pair_invitation_attempts (user_id)
  VALUES (v_uid)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT * INTO v_attempt
  FROM public.pair_invitation_attempts
  WHERE user_id = v_uid
  FOR UPDATE;

  -- If previously locked out, but lockout duration has expired, reset lock state and failed count
  IF v_attempt.locked_until IS NOT NULL AND v_attempt.locked_until <= now() THEN
    UPDATE public.pair_invitation_attempts
    SET failed_count = 0,
        locked_until = NULL,
        window_started_at = now(),
        updated_at = now()
    WHERE user_id = v_uid;

    SELECT * INTO v_attempt
    FROM public.pair_invitation_attempts
    WHERE user_id = v_uid;
  END IF;

  IF v_attempt.locked_until IS NOT NULL AND v_attempt.locked_until > now() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error_code', 'RATE_LIMITED',
      'locked_until', v_attempt.locked_until
    );
  END IF;

  IF v_attempt.window_started_at + v_window <= now() THEN
    UPDATE public.pair_invitation_attempts
    SET failed_count = 0,
        window_started_at = now(),
        updated_at = now()
    WHERE user_id = v_uid;

    SELECT * INTO v_attempt
    FROM public.pair_invitation_attempts
    WHERE user_id = v_uid;
  END IF;

  v_code_clean := upper(regexp_replace(trim(coalesce(p_code, '')), '[^A-Za-z0-9]', '', 'g'));
  IF length(v_code_clean) < 6 OR length(v_code_clean) > 8 THEN
    v_next_failed := v_attempt.failed_count + 1;
    UPDATE public.pair_invitation_attempts
    SET failed_count = v_next_failed,
        window_started_at = v_attempt.window_started_at,
        locked_until = CASE WHEN v_next_failed >= v_max_attempts THEN now() + v_lock_duration ELSE NULL END,
        updated_at = now()
    WHERE user_id = v_uid;

    RETURN jsonb_build_object(
      'ok', false,
      'error_code', CASE WHEN v_next_failed >= v_max_attempts THEN 'RATE_LIMITED' ELSE 'INVALID_OR_EXPIRED_CODE' END
    );
  END IF;

  v_code_hash := encode(digest(v_code_clean, 'sha256'), 'hex');

  -- Step 1: Find invitation record to get coach_id without initial lock
  SELECT * INTO v_inv
  FROM public.pair_invitations
  WHERE code_hash = v_code_hash;

  IF NOT FOUND THEN
    v_next_failed := v_attempt.failed_count + 1;
    UPDATE public.pair_invitation_attempts
    SET failed_count = v_next_failed,
        window_started_at = v_attempt.window_started_at,
        locked_until = CASE WHEN v_next_failed >= v_max_attempts THEN now() + v_lock_duration ELSE NULL END,
        updated_at = now()
    WHERE user_id = v_uid;

    RETURN jsonb_build_object(
      'ok', false,
      'error_code', CASE WHEN v_next_failed >= v_max_attempts THEN 'RATE_LIMITED' ELSE 'INVALID_OR_EXPIRED_CODE' END
    );
  END IF;

  v_initial_coach_id := v_inv.coach_id;

  -- Step 2: Lock the issuing coach's profile row first to verify existence and unify lock order with create_pair_invitation and avoid deadlocks
  SELECT 1 INTO v_dummy FROM public.profiles WHERE id = v_initial_coach_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'COACH_NOT_FOUND: Coach profile does not exist';
  END IF;

  -- Step 3: Lock the invitation row and re-verify validity, used/revoked status, and coach pair state atomically
  SELECT * INTO v_inv
  FROM public.pair_invitations
  WHERE id = v_inv.id
  FOR UPDATE;

  -- Re-verify coach_id consistency after lock re-acquisition
  IF v_inv.coach_id IS DISTINCT FROM v_initial_coach_id THEN
    RAISE EXCEPTION 'INVITATION_CHANGED: Invitation coach mismatch after lock re-acquisition';
  END IF;

  IF v_inv.used_at IS NOT NULL
     OR v_inv.revoked_at IS NOT NULL
     OR v_inv.expires_at <= now() THEN
    v_next_failed := v_attempt.failed_count + 1;
    UPDATE public.pair_invitation_attempts
    SET failed_count = v_next_failed,
        window_started_at = v_attempt.window_started_at,
        locked_until = CASE WHEN v_next_failed >= v_max_attempts THEN now() + v_lock_duration ELSE NULL END,
        updated_at = now()
    WHERE user_id = v_uid;

    RETURN jsonb_build_object(
      'ok', false,
      'error_code', CASE WHEN v_next_failed >= v_max_attempts THEN 'RATE_LIMITED' ELSE 'INVALID_OR_EXPIRED_CODE' END
    );
  END IF;

  IF v_inv.coach_id = v_uid THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'CANNOT_PAIR_SELF');
  END IF;

  -- Verify coach is not already paired in the meantime (under coach profile lock)
  IF EXISTS (
    SELECT 1 FROM public.coach_athlete_pairs
    WHERE coach_id = v_inv.coach_id AND dissolved_at IS NULL
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error_code', 'COACH_ALREADY_PAIRED');
  END IF;

  -- Mark invitation as used (single-use atomic update) & clear failure counter
  UPDATE public.pair_invitations
  SET used_at = now(), athlete_id = v_uid
  WHERE id = v_inv.id;

  UPDATE public.pair_invitation_attempts
  SET failed_count = 0,
      window_started_at = now(),
      locked_until = NULL,
      updated_at = now()
    WHERE user_id = v_uid;

  -- Create active pair
  INSERT INTO public.coach_athlete_pairs (coach_id, athlete_id)
  VALUES (v_inv.coach_id, v_uid)
  RETURNING * INTO v_new_pair;

  RETURN jsonb_build_object(
    'ok', true,
    'pair', jsonb_build_object(
      'id', v_new_pair.id,
      'coach_id', v_new_pair.coach_id,
      'athlete_id', v_new_pair.athlete_id,
      'created_at', v_new_pair.created_at,
      'dissolved_at', v_new_pair.dissolved_at
    )
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, auth;

REVOKE ALL ON FUNCTION public.redeem_pair_invitation(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_pair_invitation(TEXT) TO authenticated;

-- RPC: dissolve_pair (Soft-dissolve; preserves competitions rows while RLS blocks access)
CREATE OR REPLACE FUNCTION public.dissolve_pair(p_pair_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_pair public.coach_athlete_pairs%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: login required';
  END IF;

  SELECT * INTO v_pair
  FROM public.coach_athlete_pairs
  WHERE id = p_pair_id AND dissolved_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PAIR_NOT_FOUND: Active pair not found';
  END IF;

  IF v_pair.coach_id <> v_uid AND v_pair.athlete_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: You are not a member of this pair';
  END IF;

  UPDATE public.coach_athlete_pairs
  SET dissolved_at = now()
  WHERE id = p_pair_id;

  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = extensions, public, auth;

REVOKE ALL ON FUNCTION public.dissolve_pair(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dissolve_pair(UUID) TO authenticated;

COMMIT;
