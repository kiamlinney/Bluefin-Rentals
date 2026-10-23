-- The auth.users triggers that create and update each account's profile.
-- A public-schema dump leaves them out because they live on auth.users.
-- Copied from the live database (pg_get_triggerdef, 2026-10-21).

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE TRIGGER on_auth_user_updated AFTER UPDATE ON auth.users
    FOR EACH ROW WHEN (((old.email)::text IS DISTINCT FROM (new.email)::text))
    EXECUTE FUNCTION public.handle_user_updated();
