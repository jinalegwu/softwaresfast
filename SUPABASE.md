# Static classroom setup (Supabase)

The GitHub Pages classroom uses Supabase Auth for classroom sign-in and Supabase Postgres for posts, comments, and replies. The enrollment page and its existing manual process are unchanged. Enrollment approval is not checked by this classroom; institute staff explicitly add each permitted account to the classroom.

## One-time setup

1. Create a Supabase project.
2. In **Authentication → Providers**, enable Email. Configure email confirmation and the email templates to suit your institute.
3. In **Authentication → URL Configuration**, add the live site as a Site URL and allow the classroom redirect, for example `https://www.softwaresfast.com/classroom.html`. Add any local development URL you use.
4. Open **SQL Editor**, paste all of `supabase/schema.sql`, and run it. This creates the classroom tables, profile trigger, and Row Level Security (RLS) policies.
5. Open **Project Settings → API** and copy the Project URL and the **anon / publishable** key into `supabase-config.js`:

   ```js
   window.SOFTWARESFAST_SUPABASE = {
     url: 'https://YOUR_PROJECT_ID.supabase.co',
     anonKey: 'YOUR_ANON_OR_PUBLISHABLE_KEY',
   };
   ```

   These are intended for browser use. Never put a `service_role` key, database password, or secret key in this file.
6. Commit and push the site files to `main`. GitHub Pages then serves the classroom and configuration file.

## Add classroom members and instructors

Users can create accounts at `classroom-login.html`, but a new account has no classroom access until a trusted institute administrator adds a membership. Do this in Supabase **SQL Editor**, not in browser code. Replace the example email with the exact account email:

```sql
insert into public.classroom_memberships (classroom_id, user_id, role)
select classroom.id, auth_user.id, 'member'
from public.classrooms classroom
join auth.users auth_user on lower(auth_user.email) = lower('student@example.com')
where classroom.slug = 'main'
on conflict (classroom_id, user_id)
do update set role = excluded.role;
```

To grant instructor rights, use the same statement but change `'member'` to `'instructor'`. Only trusted administrators with SQL Editor access should run these statements. The browser cannot add memberships or change roles.

If the insert reports zero rows, check that the person has completed Supabase sign-up and that the email matches an account in **Authentication → Users**. Check membership with:

```sql
select classroom.slug, membership.role, auth_user.email
from public.classroom_memberships membership
join public.classrooms classroom on classroom.id = membership.classroom_id
join auth.users auth_user on auth_user.id = membership.user_id
order by classroom.slug, auth_user.email;
```

## Access rules and limitations

- Signed-out users and non-members cannot read classroom data.
- Classroom members can read posts and add comments/replies.
- Only instructors can create, edit, or delete their own posts.
- Members can edit or delete only their own comments and replies.
- RLS enforces these rules in the database; hiding a button in the page is not the security boundary.
- This starter creates one `main` classroom. Enrollment records, photos, attendance, and reviewer operations are not moved to Supabase by this change.
- Existing posts in the old Node JSON file are not copied by this setup; the Supabase classroom starts empty.
- Email/password reset and membership management are handled in Supabase Auth and the Supabase dashboard for now.
