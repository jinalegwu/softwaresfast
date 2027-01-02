# Backend & Student Authentication

The site now ships with a small Node/Express backend that authenticates students by **email + password**.

> The static GitHub Pages classroom uses Supabase directly for classroom sign-in, posts, comments, and replies. See [SUPABASE.md](SUPABASE.md) for the current static classroom setup. The Node classroom API below remains for deployments that run this backend; GitHub Pages cannot run it. The enrollment page and manual enrollment process are unchanged.

## Run locally

```bash
npm install
cp .env.example .env   # configure the reviewer email, JWT secret, staff setup token, and encryption key
npm start
# open http://localhost:3000/login.html
```

> Enrollment, login, reviewer approval, and Classroom access all require this Node backend; browser-only or static-hosted checks are not used for authentication.
> For production, set `VERIFIER_EMAILS`, a strong `STAFF_SETUP_TOKEN`, and a unique `ENROLLMENT_ENCRYPTION_KEY` as secure environment variables. Generate the encryption key with the command in `.env.example`.
> To bootstrap a reviewer, add their email to `VERIFIER_EMAILS`, create the account at `login.html?next=student-verification` with the setup token, then rotate/remove the token.

## API

| Method | Route | Body | Description |
| --- | --- | --- | --- |
| POST | `/api/enrollments` | Student details, consent, and face photo | Submit an enrollment for manual staff review |
| POST | `/api/enrollments/:id/passcode` | – | Generate a one-time 24-character approval passcode (returned only once; expires in 24 hours) |
| GET | `/api/enrollments/pending` | – | List pending submissions (configured reviewers only) |
| GET | `/api/enrollments/:id/documents/:kind` | – | Read a submission image (configured reviewers only) |
| POST | `/api/enrollments/:id/review` | `{ status: "approved" \| "rejected", note? }` | Approve or reject an enrollment (configured reviewers only) |
| POST | `/api/auth/register` | `{ name, email, password, approvalCode }` | Create an account and return its safe student record, including enrollment phone and program |
| POST | `/api/auth/login` | `{ email, password }` | Sign in |
| POST | `/api/auth/logout` | – | Clear the session |
| GET | `/api/auth/me` | – | Return the signed-in student's safe record |
| GET | `/api/classroom/access` | – | Verify an approved student or configured lecturer and return its classroom role |
| GET | `/api/classroom/posts` | – | Read classroom posts, comments, and replies |
| POST | `/api/classroom/posts` | `{ content }` | Create a classroom post |
| POST | `/api/classroom/posts/:postId/comments` | `{ content }` | Comment on a post |
| POST | `/api/classroom/posts/:postId/comments/:commentId/replies` | `{ content }` | Reply to a comment |

Students complete the three steps: submit enrollment details and a face photo, automatically generate a one-time approval passcode, then show that passcode to staff and wait for approval. The student must save the generated code; only its hash is stored, and it is shown once on the enrollment confirmation screen. After staff approval, the student enters their email and code during account registration; the code is consumed once and expires after 24 hours. Registration returns a safe student record with the enrollment's phone and program, and the same record is available later from `GET /api/auth/me`. Expired, unused codes can be regenerated, but staff must approve the replacement. Classroom routes still enforce the approved enrollment on every request.

Reviewers must have a registered account whose email is listed in `VERIFIER_EMAILS`; the review UI is `student-verification.html`. The staff approval button stays disabled until the enrollment has a generated passcode. Rejected students may submit a new application. Lecturer accounts listed in `LECTURER_EMAILS` can register as staff and access the classroom without student enrollment approval. Creating an account for any configured reviewer or lecturer also requires `STAFF_SETUP_TOKEN`; share that token only with trusted staff, and rotate or remove it after staff accounts are provisioned.

Enrollment photos are encrypted at rest with AES-256-GCM and are only returned through reviewer-authenticated endpoints. An ID image may be submitted by legacy/API clients, but it is not required for enrollment. Use HTTPS in production and define a retention policy for approved applications and their documents. Existing student accounts must have an approved enrollment record before they can use the Classroom.

## Security measures

- Passwords hashed with **bcrypt** (cost 12); never stored or returned in plain text
- Session in a signed **JWT** inside an `HttpOnly`, `SameSite=Strict` cookie (`Secure` in production)
- Generic "Invalid email or password" error and constant-time-style check to avoid account enumeration
- **Rate limiting** on auth routes, **helmet** security headers, request size limit
- Static serving is whitelisted so `server.js`, `.env`, and `data/` are never exposed
- Classroom reads and writes require an existing registered account session; write endpoints are rate limited and validate message length
- Enrollment images are size/type checked, encrypted at rest, and only served to configured reviewers; enrollment and review submissions are rate limited

## Before production

- Replace the JSON file store (`data/students.json`) with a real database (PostgreSQL, MongoDB, etc.)
- Set `NODE_ENV=production` and a strong `JWT_SECRET`, and serve over HTTPS
- Consider email verification and password reset
- Replace the classroom JSON file store (`data/classroom.json`) with the production database
- Replace JSON enrollment storage and local encrypted files with a managed database and private object storage before scaling
