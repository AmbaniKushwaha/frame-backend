# Frame

A small photo-sharing app with user accounts, profile pages, photo posts, and a shared feed. Built with Node.js, Express, MongoDB, EJS, Multer, and ImageKit.

## Requirements

- Node.js 18 or newer
- A [MongoDB Atlas](https://www.mongodb.com/atlas) cluster and connection string (`MONGODB_URI`)
- An [ImageKit](https://imagekit.io/) account (`IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, and `IMAGEKIT_URL_ENDPOINT`)

## Run locally

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env` (loaded automatically via `dotenv`) and set `MONGODB_URI` to your MongoDB Atlas connection string, along with a long random `SESSION_SECRET`, your ImageKit credentials (`IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`), `APP_BASE_URL`, SMTP settings (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) for password reset and password-change emails, and `GOOGLE_CLIENT_ID` if you enable Continue with Google.
3. Start the app with `npm run dev` for development or `npm start` for a regular run.
4. Open `http://localhost:3000` and create an account.

## Email Delivery Setup (Password Reset & Confirmation)

Password reset links (built from `APP_BASE_URL`) and password-change confirmation emails use a single reusable Nodemailer SMTP transporter configured from `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`.

1. **Choose an SMTP provider** (such as Gmail with an App Password, Brevo, Resend SMTP, Postmark, or Mailtrap for local testing) and copy the host, port (`587` with `SMTP_SECURE=false` for STARTTLS, or `465` with `SMTP_SECURE=true` for implicit TLS), username, password, and verified sender address (`SMTP_FROM`).
2. **Local development:** Set `APP_BASE_URL=http://localhost:3000` and your `SMTP_*` values in `.env`. Never hardcode credentials or commit `.env`.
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
3. Under **Authorized JavaScript origins**, add `http://localhost:3000` for local development and your deployed Render URL (for example `https://your-service.onrender.com`).
4. Copy the generated Client ID into `.env` locally (and your hosting provider’s environment settings in production) as `GOOGLE_CLIENT_ID=...`. Google ID tokens are verified server-side via `google-auth-library`; never put client secrets in browser code or commit `.env`.

## Deploy on Render

1. Create a new **Web Service** in Render connected to your repository (Node runtime `>=20.0.0`).
2. Set the **Build Command** to `npm install` and the **Start Command** to `npm start`.
3. Set the **Health Check Path** to `/healthz`.
4. Add your deployment server’s outbound IP addresses (available in Render’s service networking details) to your MongoDB Atlas **IP Access List**.
5. Configure these environment variables in Render (**Environment → Environment Variables**):
   - `NODE_ENV=production`
   - `MONGODB_URI` (MongoDB Atlas connection string with database path, e.g. `/frame`)
   - `SESSION_SECRET` (long random secret string)
   - `IMAGEKIT_PUBLIC_KEY`
   - `IMAGEKIT_PRIVATE_KEY`
   - `IMAGEKIT_URL_ENDPOINT`
   - `MAX_VIDEO_SIZE_MB` (optional, defaults to `50`)
   - `APP_BASE_URL` (for example `https://<your-service>.onrender.com`, used for password reset links)
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` (SMTP credentials for password reset and password-change emails)
   - `GOOGLE_CLIENT_ID` (optional, required if enabling Continue with Google; add `https://<your-service>.onrender.com` to Google Cloud Authorized JavaScript origins)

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
config/       Database connection and ImageKit SDK configuration
middleware/   Authentication, flash messages, and Multer memory upload handling
models/       Mongoose User and Post models
public/       Stylesheets and browser JavaScript
routes/       Authentication, feed, post, and profile endpoints
uploads/      Legacy local development uploads (served statically until migrated)
views/        EJS templates and shared page partials
app.js        Express configuration and route wiring
server.js     Database connection and HTTP server startup
```

## Notes

Keep `IMAGEKIT_PRIVATE_KEY` in `.env` on the server only—never expose it in client-side code or commit `.env`. Set `NODE_ENV=production` behind HTTPS so session cookies use the secure flag. Add CSRF protection and image content inspection before exposing write routes to untrusted traffic.
