# Backend & Student Authentication

The site now ships with a small Node/Express backend that authenticates students by **email + password**.

## Run locally

```bash
npm install
cp .env.example .env   # then set JWT_SECRET to a long random string
npm start
# open http://localhost:3000/login.html
```

> The login page must be opened through this server (not by double-clicking the file or via GitHub Pages), because it calls `/api/auth/*`.
> The Classroom also requires the Node backend; its verification is enforced by the server, not by a browser-only demo.

## API

| Method | Route | Body | Description |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | `{ name, email, password }` | Create a student account and sign in |
| POST | `/api/auth/login` | `{ email, password }` | Sign in |
| POST | `/api/auth/logout` | – | Clear the session |
| GET | `/api/auth/me` | – | Current signed-in student |
| GET | `/api/classroom/access` | – | Verify the signed-in registered account and return its classroom role |
| GET | `/api/classroom/posts` | – | Read classroom posts, comments, and replies |
| POST | `/api/classroom/posts` | `{ content }` | Create a classroom post |
| POST | `/api/classroom/posts/:postId/comments` | `{ content }` | Comment on a post |
| POST | `/api/classroom/posts/:postId/comments/:commentId/replies` | `{ content }` | Reply to a comment |

Classroom routes require the same authenticated account cookie as student login. All registered accounts can participate as students. To label registered lecturer accounts, set `LECTURER_EMAILS` to a comma-separated list of their account emails in `.env`; only accounts that have also registered and signed in are admitted.

## Security measures

- Passwords hashed with **bcrypt** (cost 12); never stored or returned in plain text
- Session in a signed **JWT** inside an `HttpOnly`, `SameSite=Strict` cookie (`Secure` in production)
- Generic "Invalid email or password" error and constant-time-style check to avoid account enumeration
- **Rate limiting** on auth routes, **helmet** security headers, request size limit
- Static serving is whitelisted so `server.js`, `.env`, and `data/` are never exposed
- Classroom reads and writes require an existing registered account session; write endpoints are rate limited and validate message length

## Before production

- Replace the JSON file store (`data/students.json`) with a real database (PostgreSQL, MongoDB, etc.)
- Set `NODE_ENV=production` and a strong `JWT_SECRET`, and serve over HTTPS
- Consider email verification and password reset
- Replace the classroom JSON file store (`data/classroom.json`) with the production database
