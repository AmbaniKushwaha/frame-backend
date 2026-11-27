# Frame

A small photo-sharing app with user accounts, profile pages, photo posts, and a shared feed. Built with Node.js, Express, MongoDB, EJS, Multer, and ImageKit.

## Requirements

- Node.js 18 or newer
- A [MongoDB Atlas](https://www.mongodb.com/atlas) cluster and connection string (`MONGODB_URI`)
- An [ImageKit](https://imagekit.io/) account (`IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, and `IMAGEKIT_URL_ENDPOINT`)

## Run locally

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env` (loaded automatically via `dotenv`) and set `MONGODB_URI` to your MongoDB Atlas connection string, along with a long random `SESSION_SECRET`, your ImageKit credentials (`IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`), and SMTP email settings (`APP_URL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`) for password reset emails.
3. Start the app with `npm run dev` for development or `npm start` for a regular run.
4. Open `http://localhost:3000` and create an account.

## MongoDB Atlas & Deployment Setup

1. **Create an Atlas database user:** In the MongoDB Atlas dashboard, open **Security → Database Access**, click **Add New Database User**, choose **Password** authentication, create a username and strong password, and grant **Read and write to any database** (or scope privileges specifically to your database, such as `frame`).
2. **Copy the Atlas-provided connection string:** Open **Deployment → Database**, click **Connect → Drivers**, choose **Node.js**, and copy the `mongodb+srv://...` connection string. Replace `<db_username>` and `<db_password>` with your database user credentials (URL-encoding any special characters in the password) and include a database name in the path (for example `/frame`), such as:
   `mongodb+srv://<db_username>:<db_password>@<cluster-host>/frame?retryWrites=true&w=majority&appName=Frame`
3. **Update the Atlas IP Access List:** Open **Security → Network Access**, click **Add IP Address**, and add your local IP for local development as well as your deployment server’s outbound IP address(es) so your production app can reach the cluster.
4. **Configure your hosting provider environment:** In your hosting provider’s dashboard, open **Environment Variables** (or Config Vars) and set `MONGODB_URI` to your Atlas connection string alongside `SESSION_SECRET`, `NODE_ENV=production`, `APP_URL`, ImageKit keys, and SMTP variables. Never commit `.env` to version control or print database credentials in logs.

New post photos (`/frame/posts`), short videos (`/frame/videos`), and profile avatars (`/frame/avatars`) are buffered in memory by Multer and uploaded server-side to ImageKit via the official `@imagekit/nodejs` SDK without writing new media files to local disk. Removing or replacing ImageKit-hosted photos or videos automatically deletes the removed asset from ImageKit. Existing local files in `uploads/` continue to be served statically from `/uploads` until migrated.

## Features

- Account registration with hashed passwords, session-based login, and forgot/reset password email flow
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
