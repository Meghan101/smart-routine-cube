-- Lets people delete their own account from the dashboard. Their tasks, history, settings and cube
-- key go with it, because every table points back to auth.users with "on delete cascade".
create function public.delete_account() returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.me();
begin
  delete from auth.users where id = me;
end $$;

revoke execute on function public.delete_account() from public, anon, authenticated;
grant execute on function public.delete_account() to authenticated;
