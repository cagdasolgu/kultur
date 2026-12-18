-- 036: Salon Takip Çizelgesi kayıtlarına not / yorum
-- Çizelgeyi görebilen herkes (genel yönetici ve sahne yetkilileri) her kayda not ekleyebilir; değiştiremediği sahnelerde de.
-- Not yazan kişinin adı ve zamanıyla görünür. Kişi kendi notunu, genel yönetici her notu silebilir.

create table public.hall_alloc_comments (
  id         bigint generated always as identity primary key,
  alloc_id   bigint not null references public.hall_allocs(id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body       text not null check (length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index hall_alloc_comments_alloc_idx on public.hall_alloc_comments(alloc_id, created_at);
create index hall_alloc_comments_user_idx on public.hall_alloc_comments(user_id);
alter table public.hall_alloc_comments enable row level security;
create policy "hac_read" on public.hall_alloc_comments for select using ((select public.is_hall_editor()));
create policy "hac_ins" on public.hall_alloc_comments for insert with check ((select public.is_hall_editor()) and user_id = (select auth.uid()));
create policy "hac_del" on public.hall_alloc_comments for delete using (user_id = (select auth.uid()) or (select public.is_admin()));

-- Notlar yazan kişinin adıyla (profiller herkese açık olmadığı için)
create or replace function public.hall_comments(p_alloc bigint)
returns table(id bigint, user_id uuid, author text, body text, created_at timestamptz, mine boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_hall_editor() then raise exception 'Yetkiniz yok.'; end if;
  return query
    select c.id, c.user_id,
           coalesce(nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), split_part(u.email::text, '@', 1)),
           c.body, c.created_at, c.user_id = auth.uid()
    from public.hall_alloc_comments c join auth.users u on u.id = c.user_id left join public.profiles p on p.id = c.user_id
    where c.alloc_id = p_alloc order by c.created_at;
end $$;
revoke execute on function public.hall_comments(bigint) from public, anon;
grant execute on function public.hall_comments(bigint) to authenticated;
