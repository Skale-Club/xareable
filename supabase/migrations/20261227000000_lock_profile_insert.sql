-- Closes two gaps left by 20260821000000_lock_profile_privileged_columns.sql.
--
-- 1. That lock is BEFORE UPDATE only, while "Users can insert own profile" lets a signed-in user
--    create their own row. The signup trigger normally creates it first, but it swallows its errors,
--    so an account can exist without a profile. Its owner could then insert one with is_admin = true.
-- 2. is_business was not pinned: any user could set it on their own row.

CREATE OR REPLACE FUNCTION public.enforce_profile_privileged_columns_lock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.is_admin := false;
      NEW.is_affiliate := false;
      NEW.is_business := false;
      NEW.referred_by_affiliate_id := NULL;
    ELSE
      NEW.is_admin := OLD.is_admin;
      NEW.is_affiliate := OLD.is_affiliate;
      NEW.is_business := OLD.is_business;
      NEW.referred_by_affiliate_id := OLD.referred_by_affiliate_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_profile_privileged_columns_lock_trigger ON public.profiles;
CREATE TRIGGER enforce_profile_privileged_columns_lock_trigger
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_privileged_columns_lock();
