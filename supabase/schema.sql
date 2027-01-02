create table if not exists public.classrooms (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 100),
  created_at timestamptz not null default now()
);

create table if not exists public.classroom_memberships (
  classroom_id uuid not null references public.classrooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('instructor', 'member')),
  created_at timestamptz not null default now(),
  primary key (classroom_id, user_id)
);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  classroom_id uuid not null references public.classrooms(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete restrict,
  content text not null check (char_length(trim(content)) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (classroom_id, id)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete restrict,
  content text not null check (char_length(trim(content)) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (post_id, id)
);

create table if not exists public.replies (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null,
  comment_id uuid not null,
  author_id uuid not null references auth.users(id) on delete restrict,
  content text not null check (char_length(trim(content)) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (post_id, comment_id)
    references public.comments(post_id, id) on delete cascade
);

create index if not exists classroom_memberships_user_idx
  on public.classroom_memberships(user_id);
create index if not exists posts_classroom_created_idx
  on public.posts(classroom_id, created_at desc);
create index if not exists comments_post_created_idx
  on public.comments(post_id, created_at);
create index if not exists replies_comment_created_idx
  on public.replies(comment_id, created_at);

insert into public.classrooms (slug, name)
values ('main', 'Softwaresfast Institute Classroom')
on conflict (slug) do nothing;

create or replace function public.handle_new_classroom_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, display_name)
  values (
    new.id,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'Class member'
    )
  )
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_classroom on auth.users;
create trigger on_auth_user_created_classroom
  after insert on auth.users
  for each row execute function public.handle_new_classroom_user();

insert into public.profiles (user_id, display_name)
select
  users.id,
  coalesce(
    nullif(trim(users.raw_user_meta_data ->> 'display_name'), ''),
    nullif(split_part(coalesce(users.email, ''), '@', 1), ''),
    'Class member'
  )
from auth.users users
on conflict (user_id) do nothing;

create or replace function public.is_classroom_member(target_classroom_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.classroom_memberships membership
    where membership.classroom_id = target_classroom_id
      and membership.user_id = (select auth.uid())
  );
$$;

create or replace function public.is_classroom_instructor(target_classroom_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.classroom_memberships membership
    where membership.classroom_id = target_classroom_id
      and membership.user_id = (select auth.uid())
      and membership.role = 'instructor'
  );
$$;

create or replace function public.is_post_classroom_member(target_post_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.posts post
    join public.classroom_memberships membership
      on membership.classroom_id = post.classroom_id
    where post.id = target_post_id
      and membership.user_id = (select auth.uid())
  );
$$;

create or replace function public.are_classroom_peers(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target_user_id = (select auth.uid())
    or exists (
      select 1
      from public.classroom_memberships mine
      join public.classroom_memberships peer_membership
        on peer_membership.classroom_id = mine.classroom_id
      where mine.user_id = (select auth.uid())
        and peer_membership.user_id = target_user_id
    );
$$;

revoke all on function public.handle_new_classroom_user() from public, anon, authenticated;
revoke all on function public.is_classroom_member(uuid) from public, anon;
revoke all on function public.is_classroom_instructor(uuid) from public, anon;
revoke all on function public.is_post_classroom_member(uuid) from public, anon;
revoke all on function public.are_classroom_peers(uuid) from public, anon;
grant execute on function public.is_classroom_member(uuid) to authenticated;
grant execute on function public.is_classroom_instructor(uuid) to authenticated;
grant execute on function public.is_post_classroom_member(uuid) to authenticated;
grant execute on function public.are_classroom_peers(uuid) to authenticated;

alter table public.classrooms enable row level security;
alter table public.profiles enable row level security;
alter table public.classroom_memberships enable row level security;
alter table public.posts enable row level security;
alter table public.comments enable row level security;
alter table public.replies enable row level security;

revoke all on public.classrooms, public.profiles, public.classroom_memberships,
  public.posts, public.comments, public.replies from anon, authenticated;
grant select on public.classrooms, public.classroom_memberships, public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant select, insert, update, delete on public.posts, public.comments, public.replies to authenticated;

drop policy if exists "Class members can read their classroom" on public.classrooms;
create policy "Class members can read their classroom"
  on public.classrooms for select to authenticated
  using (public.is_classroom_member(id));

drop policy if exists "Classmates can read display names" on public.profiles;
create policy "Classmates can read display names"
  on public.profiles for select to authenticated
  using (public.are_classroom_peers(user_id));

drop policy if exists "Users can update their own display name" on public.profiles;
create policy "Users can update their own display name"
  on public.profiles for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Members can read classroom memberships" on public.classroom_memberships;
create policy "Members can read classroom memberships"
  on public.classroom_memberships for select to authenticated
  using (public.is_classroom_member(classroom_id));

drop policy if exists "Members can read classroom posts" on public.posts;
create policy "Members can read classroom posts"
  on public.posts for select to authenticated
  using (public.is_classroom_member(classroom_id));

drop policy if exists "Instructors can create posts" on public.posts;
create policy "Instructors can create posts"
  on public.posts for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and public.is_classroom_instructor(classroom_id)
  );

drop policy if exists "Instructors can edit their own posts" on public.posts;
create policy "Instructors can edit their own posts"
  on public.posts for update to authenticated
  using (
    author_id = (select auth.uid())
    and public.is_classroom_instructor(classroom_id)
  )
  with check (
    author_id = (select auth.uid())
    and public.is_classroom_instructor(classroom_id)
  );

drop policy if exists "Instructors can delete their own posts" on public.posts;
create policy "Instructors can delete their own posts"
  on public.posts for delete to authenticated
  using (
    author_id = (select auth.uid())
    and public.is_classroom_instructor(classroom_id)
  );

drop policy if exists "Members can read comments" on public.comments;
create policy "Members can read comments"
  on public.comments for select to authenticated
  using (
    exists (
      select 1 from public.posts post
      where post.id = comments.post_id
        and public.is_classroom_member(post.classroom_id)
    )
  );

drop policy if exists "Members can add comments" on public.comments;
create policy "Members can add comments"
  on public.comments for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (
      select 1 from public.posts post
      where post.id = comments.post_id
        and public.is_classroom_member(post.classroom_id)
    )
  );

drop policy if exists "Members can edit their own comments" on public.comments;
create policy "Members can edit their own comments"
  on public.comments for update to authenticated
  using (
    author_id = (select auth.uid())
    and public.is_post_classroom_member(post_id)
  )
  with check (
    author_id = (select auth.uid())
    and public.is_post_classroom_member(post_id)
  );

drop policy if exists "Members can delete their own comments" on public.comments;
create policy "Members can delete their own comments"
  on public.comments for delete to authenticated
  using (
    author_id = (select auth.uid())
    and public.is_post_classroom_member(post_id)
  );

drop policy if exists "Members can read replies" on public.replies;
create policy "Members can read replies"
  on public.replies for select to authenticated
  using (
    exists (
      select 1 from public.posts post
      where post.id = replies.post_id
        and public.is_classroom_member(post.classroom_id)
    )
  );

drop policy if exists "Members can add replies" on public.replies;
create policy "Members can add replies"
  on public.replies for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (
      select 1 from public.posts post
      where post.id = replies.post_id
        and public.is_classroom_member(post.classroom_id)
    )
  );

drop policy if exists "Members can edit their own replies" on public.replies;
create policy "Members can edit their own replies"
  on public.replies for update to authenticated
  using (
    author_id = (select auth.uid())
    and public.is_post_classroom_member(post_id)
  )
  with check (
    author_id = (select auth.uid())
    and public.is_post_classroom_member(post_id)
  );

drop policy if exists "Members can delete their own replies" on public.replies;
create policy "Members can delete their own replies"
  on public.replies for delete to authenticated
  using (
    author_id = (select auth.uid())
    and public.is_post_classroom_member(post_id)
  );
