-- Parent rows must belong to the same owner (NFR security). The insert and update policies
-- checked only owner_id = auth.uid(), and a foreign key is checked without RLS, so a user
-- who knew another account's attempt UUID could create attempt_metrics / attempt_keypoints
-- rows under it (both use attempt_id as the primary key, which would then block the real
-- owner's save) or attach an attempt to someone else's session. UUIDs are not guessable,
-- so this was never reachable in practice; the policies now say it explicitly.
--
-- Same policy names as the init migration, so nothing else changes. The checks run under
-- the caller's RLS as well, so they only ever see the caller's own rows.

-- consents
drop policy if exists "own rows - insert" on public.consents;
drop policy if exists "own rows - update" on public.consents;
create policy "own rows - insert" on public.consents for insert to authenticated
  with check (owner_id = (select auth.uid()) and (subject_id is null or exists (select 1 from public.subjects p where p.id = subject_id and p.owner_id = (select auth.uid()))));
create policy "own rows - update" on public.consents for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and (subject_id is null or exists (select 1 from public.subjects p where p.id = subject_id and p.owner_id = (select auth.uid()))));

-- sessions
drop policy if exists "own rows - insert" on public.sessions;
drop policy if exists "own rows - update" on public.sessions;
create policy "own rows - insert" on public.sessions for insert to authenticated
  with check (owner_id = (select auth.uid()) and (subject_id is null or exists (select 1 from public.subjects p where p.id = subject_id and p.owner_id = (select auth.uid()))));
create policy "own rows - update" on public.sessions for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and (subject_id is null or exists (select 1 from public.subjects p where p.id = subject_id and p.owner_id = (select auth.uid()))));

-- attempts
drop policy if exists "own rows - insert" on public.attempts;
drop policy if exists "own rows - update" on public.attempts;
create policy "own rows - insert" on public.attempts for insert to authenticated
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.sessions p where p.id = session_id and p.owner_id = (select auth.uid())));
create policy "own rows - update" on public.attempts for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.sessions p where p.id = session_id and p.owner_id = (select auth.uid())));

-- attempt_keypoints
drop policy if exists "own rows - insert" on public.attempt_keypoints;
drop policy if exists "own rows - update" on public.attempt_keypoints;
create policy "own rows - insert" on public.attempt_keypoints for insert to authenticated
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.attempts p where p.id = attempt_id and p.owner_id = (select auth.uid())));
create policy "own rows - update" on public.attempt_keypoints for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.attempts p where p.id = attempt_id and p.owner_id = (select auth.uid())));

-- attempt_metrics
drop policy if exists "own rows - insert" on public.attempt_metrics;
drop policy if exists "own rows - update" on public.attempt_metrics;
create policy "own rows - insert" on public.attempt_metrics for insert to authenticated
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.attempts p where p.id = attempt_id and p.owner_id = (select auth.uid())));
create policy "own rows - update" on public.attempt_metrics for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.attempts p where p.id = attempt_id and p.owner_id = (select auth.uid())));

-- feedback
drop policy if exists "own rows - insert" on public.feedback;
drop policy if exists "own rows - update" on public.feedback;
create policy "own rows - insert" on public.feedback for insert to authenticated
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.attempts p where p.id = attempt_id and p.owner_id = (select auth.uid())));
create policy "own rows - update" on public.feedback for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.attempts p where p.id = attempt_id and p.owner_id = (select auth.uid())));
