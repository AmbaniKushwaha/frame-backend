# Frame

A small photo-sharing app with user accounts, profile pages, photo posts, Reels, and direct messaging. Built with Node.js, Express, MongoDB, Socket.IO, Multer, ImageKit, and a separate React (`client/`) frontend.

## Requirements

- Node.js 18 or newer
- A [MongoDB Atlas](https://www.mongodb.com/atlas) cluster and connection string (`MONGODB_URI`)
- An [ImageKit](https://imagekit.io/) account (`IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, and `IMAGEKIT_URL_ENDPOINT`)

## Run locally

The project has two separate folders:
- `frame/` — Express + MongoDB + Socket.IO + ImageKit API backend
- `client/` — React + Vite + Tailwind CSS SPA frontend

1. Install backend and frontend dependencies:
   - In `frame/`: `npm install`
   - In `client/`: `npm install`
2. Configure environment variables:
   - In `frame/`: copy `.env.example` to `.env` (loaded automatically via `dotenv`) and set `MONGODB_URI`, a long random `SESSION_SECRET`, `FRONTEND_ORIGIN=http://localhost:5173`, `APP_BASE_URL=http://localhost:5173`, your ImageKit credentials (`IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`), SMTP settings (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`), and `GOOGLE_CLIENT_ID` if you enable Continue with Google.
   - In `client/`: copy `.env.example` to `.env` and set `VITE_API_BASE_URL=http://localhost:5000`.
3. Run locally:
   - **React frontend + Express API:** Run `npm run dev` in `frame/` (`http://localhost:5000`) and `npm run dev` in `client/` (`http://localhost:5173`). Add `http://localhost:5173` under Authorized JavaScript origins in Google Cloud Console if testing Google Sign-In.

## Email Delivery Setup (Password Reset & Confirmation)

Password reset links (built from `APP_BASE_URL`) and password-change confirmation emails use a single reusable Nodemailer SMTP transporter configured from `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`.

1. **Choose an SMTP provider** (such as Gmail with an App Password, Brevo, Resend SMTP, Postmark, or Mailtrap for local testing) and copy the host, port (`587` with `SMTP_SECURE=false` for STARTTLS, or `465` with `SMTP_SECURE=true` for implicit TLS), username, password, and verified sender address (`SMTP_FROM`).
2. **Local development:** Set `APP_BASE_URL=http://localhost:5173` and your `SMTP_*` values in `.env`. Never hardcode credentials or commit `.env`.
3. **Render production:** Set `APP_BASE_URL=https://<your-service>.onrender.com` along with `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` in Render’s **Environment Variables** panel.
4. If SMTP settings are missing or delivery fails, Frame never logs credentials or claims the email was sent, and reports a safe neutral message without disclosing whether an account exists.

## MongoDB Atlas & Deployment Setup

1. **Create an Atlas database user:** In the MongoDB Atlas dashboard, open **Security → Database Access**, click **Add New Database User**, choose **Password** authentication, create a username and strong password, and grant **Read and write to any database** (or scope privileges specifically to your database, such as `frame`).
2. **Copy the Atlas-provided connection string:** Open **Deployment → Database**, click **Connect → Drivers**, choose **Node.js**, and copy the `mongodb+srv://...` connection string. Replace `<db_username>` and `<db_password>` with your database user credentials (URL-encoding any special characters in the password) and include a database name in the path (for example `/frame`), such as:
   `mongodb+srv://<db_username>:<db_password>@<cluster-host>/frame?retryWrites=true&w=majority&appName=Frame`
3. **Update the Atlas IP Access List:** Open **Security → Network Access**, click **Add IP Address**, and add your local IP for local development as well as your deployment server’s outbound IP address(es) so your production app can reach the cluster.
4. **Configure your hosting provider environment:** In your hosting provider’s dashboard, open **Environment Variables** (or Config Vars) and set `MONGODB_URI` to your Atlas connection string alongside `SESSION_SECRET`, `NODE_ENV=production`, ImageKit keys, and `GOOGLE_CLIENT_ID`. Never commit `.env` to version control or print database credentials in logs.

## Google Sign-In Setup (Continue with Google)

1. Open [Google Cloud Console](https://console.cloud.google.com/), select or create a project, and configure **APIs & Services → OAuth consent screen** (External, add your app name, support email, and test users if still in Testing mode).
2. Open **APIs & Services → Credentials → Create Credentials → OAuth client ID** and choose **Web application**.
3. Under **Authorized JavaScript origins**, add `http://localhost:5173` for local development, plus your deployed frontend URL (for example `https://your-frontend.vercel.app`).
4. Copy the generated Client ID into `frame/.env` locally (and your backend host's environment settings in production) as `GOOGLE_CLIENT_ID=...`. Google ID tokens are verified server-side via `google-auth-library`; never put client secrets in browser code or commit `.env`.

## Separate Deployment (Backend on Render + Frontend on Vercel / Netlify / Render Static)

### 1. Backend Hosting Platform (e.g. Render Web Service)
1. Deploy the `frame/` directory as a Node Web Service (`>=20.0.0`).
2. **Build Command:** `npm install`
3. **Start Command:** `npm start`
4. **Health Check Path:** `/healthz`
5. Add the backend's outbound IP addresses to MongoDB Atlas **IP Access List**.
6. Set these environment variables on the backend host:
   - `NODE_ENV=production`
   - `MONGODB_URI` (MongoDB Atlas connection string with database path, e.g. `/frame`)
   - `SESSION_SECRET` (long random secret string)
   - `FRONTEND_ORIGIN` (exact deployed frontend origin, e.g. `https://your-frontend.vercel.app`, comma-separated if multiple; never `*`)
   - `BACKEND_ORIGIN` (optional, e.g. `https://your-backend.onrender.com`; Render also sets `RENDER_EXTERNAL_URL` automatically)
   - `COOKIE_SAMESITE` (optional override `lax` or `none`; automatically uses `SameSite=None; Secure` only when frontend and backend are cross-site over HTTPS, and `SameSite=Lax` when same-site)
   - `APP_BASE_URL` (frontend URL used in password reset links, e.g. `https://your-frontend.vercel.app`)
   - `IMAGEKIT_PUBLIC_KEY`
   - `IMAGEKIT_PRIVATE_KEY`
   - `IMAGEKIT_URL_ENDPOINT`
   - `MAX_VIDEO_SIZE_MB` (optional, defaults to `50`)
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
   - `GOOGLE_CLIENT_ID` (optional, required if enabling Continue with Google)

### 2. Frontend Hosting Platform (e.g. Vercel / Netlify / Render Static Site)
1. Deploy the `client/` directory as a static site / Vite app.
2. **Build Command:** `npm install && npm run build`
3. **Output Directory:** `dist`
4. Configure SPA fallback routing (`/* -> /index.html`) so client routes work on refresh.
5. Set this environment variable on the frontend host:
   - `VITE_API_BASE_URL` = `https://<your-backend-domain>` (e.g. `https://your-backend.onrender.com`, no trailing slash)

New post photos (`/frame/posts`), short videos (`/frame/videos`), and profile avatars (`/frame/avatars`) are buffered in memory by Multer and uploaded server-side to ImageKit via the official `@imagekit/nodejs` SDK without writing new media files to local disk. Removing or replacing ImageKit-hosted photos or videos automatically deletes the removed asset from ImageKit. Existing local files in `uploads/` continue to be served statically from `/uploads` until migrated.

## Features

- Account registration with hashed passwords, session-based login, Continue with Google (server-verified ID tokens), and single-use forgot/reset password emails with password-change notifications
- User follow system with Follow/Following controls on feed posts and profiles, clickable follower/following lists, and follow notifications
- Real-time one-to-one direct messages (`/messages`) powered by Socket.IO, persistent conversation history with pagination, unread badges, and message notifications
- Username search page with partial matching
- Account settings for changing your password and choosing light, dark, or system theme
- Shared feed with newest posts first, multi-photo carousel, video playback, likes (with clickable liker list), comments, downloads, and post creation/editing for your own posts
- Dedicated Reels page (`/reels`) displaying short MP4 and WebM video posts with likes, comments, downloads, viewport auto-pause, and reduced-motion support
- In-app Notifications page (`/notifications`) with unread count badge for likes and comments on your posts and mark-as-read controls
- Individual profile pages with post grid, focused post/video viewer (with likes, liker list, comments, and downloads), and profile editing
- Multer memory-buffered uploads to ImageKit cloud storage: up to 10 photos per post (8 MB each) or one short video per post (MP4/WebM, up to 90 seconds and `MAX_VIDEO_SIZE_MB`, defaulting to 50 MB)
- Ability to update captions and add, remove, or replace photos or replace videos on existing posts (with automatic ImageKit cleanup for removed assets)
- Responsive interface with motion that respects reduced-motion preferences
- Empty states, upload preview, and status messages

## Project layout

```text
../client/    React + Vite + Tailwind CSS SPA frontend (Axios + Socket.IO client)
config/       Database connection, Socket.IO, Nodemailer, and ImageKit SDK setup
controllers/  API controller logic (messaging)
middleware/   Authentication, CORS/cookie/CSRF security, and Multer memory upload handling
models/       Mongoose User, Post, Conversation, Message, and Notification models
routes/       Auth, API (/api/*), feed, post, message, and profile endpoints
uploads/      Legacy local development uploads (served statically until migrated)
app.js        Express configuration, security middleware, and /api/* routing
server.js     Database connection and HTTP server startup
```

## Notes

Keep `IMAGEKIT_PRIVATE_KEY`, `MONGODB_URI`, `SESSION_SECRET`, and `SMTP_PASS` on the backend server only—never expose them in `client/` or commit `.env`. Credentialed CORS allows only configured `FRONTEND_ORIGIN` values (never `*`), cross-site HTTPS deployments automatically use `SameSite=None; Secure`, same-site deployments use `SameSite=Lax`, and cookie-authenticated write requests are protected with session-bound CSRF tokens (`X-CSRF-Token` / `_csrf`).
