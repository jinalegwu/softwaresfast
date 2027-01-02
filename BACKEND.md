# Backend, Firebase Authentication & Classroom Firestore

The site uses Firebase Authentication for email/password sign-in, Node/Express for enrollment approval and authorization, and Cloud Firestore for classroom posts, comments, and replies. The browser never receives Firebase service-account credentials; Firebase ID tokens are verified by the Node backend before it issues the site's HTTP-only session cookie.

## Run locally

```bash
npm install
cp .env.example .env   # configure the Firebase project and protected backend secrets
npm start
# open http://localhost:3000/login.html
```

> Enrollment, login, reviewer approval, and Classroom access all require this Node backend; browser-only or static-hosted hosting is not sufficient.
> For production, set `VERIFIER_EMAILS`, a strong `STAFF_SETUP_TOKEN`, and a unique `ENROLLMENT_ENCRYPTION_KEY` as secure environment variables. Generate the encryption key with the command in `.env.example`.
> To bootstrap a reviewer, add their email to `VERIFIER_EMAILS`, create the account at `login.html?next=student-verification` with the setup token, then rotate/remove the token.

## Firebase setup

1. Create a Firebase project, enable **Authentication → Email/Password**, and enable email verification.
2. Register a Firebase Web App and copy its public config values into `firebase-config.js`. These web config values are public; do not put a service-account key in this file.
3. Add the production website domain and any local development hostname under **Authentication → Settings → Authorized domains**.
4. Create a Cloud Firestore database and deploy the repository's `firestore.rules`. These rules deny direct client access because application reads and writes go through the Node backend.
5. Create a Firebase service account for the backend. Set `FIREBASE_PROJECT_ID` and either `FIREBASE_SERVICE_ACCOUNT_JSON` (complete JSON held as a protected hosting secret) or `GOOGLE_APPLICATION_CREDENTIALS` (a protected path to the service-account file). Never commit service-account credentials.
6. Deploy the Node backend with the environment variables in `.env.example`. Enrollment and reviewer data stays in the backend's `DATA_DIR`; only classroom activity moves to Firestore.

The first classroom feed request imports existing `data/classroom.json` posts, comments, and replies into Firestore once, using stable document IDs and a migration marker. Keep a backup of that file until you have checked the feed after deployment.

Students with existing backend accounts can create a Firebase account using the same email, verify that email, and then sign in; the backend links the verified Firebase identity to the existing student record. New students still need staff-approved enrollment and their one-time approval passcode to register.

## API

| Method | Route | Body | Description |
| --- | --- | --- | --- |
| POST | `/api/enrollments` | Student details, consent, and face photo | Submit an enrollment for manual staff review |
| POST | `/api/enrollments/:id/passcode` | – | Generate a one-time 24-character approval passcode (returned only once; expires in 24 hours) |
| GET | `/api/enrollments/pending` | – | List pending submissions (configured reviewers only) |
| GET | `/api/enrollments/:id/documents/:kind` | – | Read a submission image (configured reviewers only) |
| POST | `/api/enrollments/:id/review` | `{ status: "approved" \| "rejected", note? }` | Approve or reject an enrollment (configured reviewers only) |
| POST | `/api/auth/register` | Firebase bearer token, `{ name, approvalCode, staffSetupToken }` | Link a Firebase account to an approved enrollment or existing account |
| POST | `/api/auth/login` | Verified Firebase bearer token | Sign in and issue the HTTP-only site session |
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

- Passwords are handled by Firebase Authentication and never stored by the application backend
- Firebase ID tokens are verified server-side; unverified email addresses cannot sign in
- Session in a signed **JWT** inside an `HttpOnly`, `SameSite=Strict` cookie (`Secure` in production)
- **Rate limiting** on auth routes, **helmet** security headers, request size limit
- Static serving is whitelisted so `server.js`, `.env`, and `data/` are never exposed
- Classroom reads and writes require an existing registered account session and approved enrollment; write endpoints are rate limited and validate message length
- Firestore client rules deny direct access; application access is mediated by the backend and its private service account
- Enrollment images are size/type checked, encrypted at rest, and only served to configured reviewers; enrollment and review submissions are rate limited

## Before production

- Replace the JSON file store (`data/students.json`) with a real database (PostgreSQL, MongoDB, etc.)
- Set `NODE_ENV=production` and a strong `JWT_SECRET`, and serve over HTTPS
- Configure Firebase password reset and email verification templates
- Replace JSON enrollment storage and local encrypted files with a managed database and private object storage before scaling
