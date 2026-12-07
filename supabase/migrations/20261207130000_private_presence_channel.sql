-- Private realtime channel 'mrc-online' (presence + admin broadcasts).
-- Signed-in users may join presence; only admins may send broadcasts
-- (force reload, announcements, maintenance, device bans). Anon cannot join.
create policy "mrc-online signed-in receive" on realtime.messages
  for select to authenticated
  using (realtime.topic() = 'mrc-online' and extension in ('presence', 'broadcast'));

create policy "mrc-online signed-in presence" on realtime.messages
  for insert to authenticated
  with check (realtime.topic() = 'mrc-online' and extension = 'presence');

create policy "mrc-online admin broadcast" on realtime.messages
  for insert to authenticated
  with check (realtime.topic() = 'mrc-online' and extension = 'broadcast' and public.is_admin());
