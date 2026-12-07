import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import mongoose from 'mongoose';
import {
  applySessionCookiePolicy,
  corsMiddleware,
  csrfProtection,
  ensureCsrfToken,
  rejectDisallowedCorsOrigin,
  resolveSessionCookiePolicy,
} from './middleware/security.js';
import { isImageKitError } from './config/imagekit.js';
import { redactMongoUriCredentials } from './config/db.js';
import { redactEmailSecrets } from './config/email.js';
import Notification from './models/Notification.js';
import Message from './models/Message.js';
import User from './models/User.js';
import apiRoutes from './routes/apiRoutes.js';
import cors from "cors";



const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();



app.set('trust proxy', 1);
app.locals.formatDate = (date) =>
  new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);

app.get('/healthz', (req, res) => {
  const dbReady = mongoose.connection.readyState === 1;
  res.status(dbReady ? 200 : 503).json({
    ok: dbReady,
    db: dbReady ? 'connected' : 'disconnected',
  });
});

app.get('/', (_req, res) => {
  res.json({ ok: true, service: 'frame-api' });
});

app.use(corsMiddleware);
app.use(rejectDisallowedCorsOrigin);

app.use(express.json({ limit: '20kb' }));
app.use(express.urlencoded({ extended: true, limit: '20kb' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

const initialCookiePolicy = resolveSessionCookiePolicy();
const sessionMiddleware = session({
  name: 'frame.sid',
  secret: process.env.SESSION_SECRET || 'development-only-change-me',
  resave: false,
  saveUninitialized: false,
  store: mongoose.connection.readyState === 1
    ? MongoStore.create({ client: mongoose.connection.getClient() })
    : (process.env.MONGODB_URI ? MongoStore.create({ mongoUrl: process.env.MONGODB_URI }) : undefined),
  cookie: {
    httpOnly: true,
    sameSite: initialCookiePolicy.sameSite,
    secure: initialCookiePolicy.secure,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  },
});

app.set('sessionMiddleware', sessionMiddleware);
app.use(sessionMiddleware);
app.use(applySessionCookiePolicy);

app.use(async (req, res, next) => {
  try {
    res.locals.currentUser = req.session.user || null;
    res.locals.csrfToken = req.session.user ? ensureCsrfToken(req) : '';
    if (req.session.user) {
      const [dbUser, unreadNotifications, unreadMessages] = await Promise.all([
        User.findById(req.session.user.id).select('sessionVersion'),
        Notification.countDocuments({ recipient: req.session.user.id, read: false }),
        Message.countDocuments({ recipient: req.session.user.id, readBy: { $ne: req.session.user.id } }),
      ]);
      const expectedVersion = dbUser?.sessionVersion || 0;
      const sessionVersion = req.session.user.sessionVersion || 0;
      if (!dbUser || expectedVersion !== sessionVersion) {
        delete req.session.user;
        delete req.session.csrfToken;
        res.locals.currentUser = null;
        res.locals.csrfToken = '';
        res.locals.unreadNotificationCount = 0;
        res.locals.unreadMessageCount = 0;
      } else {
        res.locals.unreadNotificationCount = unreadNotifications;
        res.locals.unreadMessageCount = unreadMessages;
      }
    } else {
      res.locals.unreadNotificationCount = 0;
      res.locals.unreadMessageCount = 0;
    }
    next();
  } catch (error) {
    next(error);
  }
});

app.use(csrfProtection);

app.use('/api', apiRoutes);

app.use(cors({
  origin: process.env.FRONTEND_URL,
  credentials: true
}));

const getUploadErrorMessage = (error) => {
  if (error.code === 'LIMIT_FILE_SIZE') {
    return error.field === 'video'
      ? `Videos must be ${process.env.MAX_VIDEO_SIZE_MB || 50} MB or smaller.`
      : 'Images must be 8 MB or smaller.';
  }
  if (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE') {
    if (error.field === 'avatar') return 'Please choose a single avatar image.';
    if (error.field === 'video') return 'You can upload one video per post.';
    return 'You can upload up to 10 photos per post.';
  }
  return error.message || 'We could not upload that file.';
};

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

app.use((error, _req, res, _next) => {
  console.error(redactMongoUriCredentials(redactEmailSecrets(error?.stack || error?.message || error)));
  if (
    error.name === 'MulterError' ||
    error.message?.startsWith('Please choose') ||
    isImageKitError(error)
  ) {
    const message = isImageKitError(error)
      ? 'We could not upload your media right now. Please check your ImageKit configuration and try again.'
      : getUploadErrorMessage(error);
    return res.status(400).json({ error: message });
  }
  return res.status(error.status || 500).json({ error: error.message || 'Please try again in a moment.' });
});

export default app;
