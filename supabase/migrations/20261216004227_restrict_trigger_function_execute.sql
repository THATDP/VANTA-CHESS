-- Trigger-only routines are not callable as ordinary SQL functions. Keep
-- their EXECUTE privilege explicit anyway so future changes cannot expose the
-- SECURITY DEFINER bodies to the API roles through a changed function shape.
revoke all on function public.vanta_auth_user_created() from public, anon, authenticated;
revoke all on function public.vanta_auth_user_updated() from public, anon, authenticated;
revoke all on function public.vanta_record_game_result() from public, anon, authenticated;
