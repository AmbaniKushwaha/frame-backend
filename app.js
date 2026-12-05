import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import mongoose from 'mongoose';
import methodOverride from 'method-override';
import flash from './middleware/flash.js';
import { isImageKitError } from './config/imagekit.js';
import Notification from './models/Notification.js';
import Message from './models/Message.js';
import User from './models/User.js';
import authRoutes from './routes/authRoutes.js';
import feedRoutes from './routes/feedRoutes.js';
import profileRoutes from './routes/profileRoutes.js';
import postRoutes from './routes/postRoutes.js';
import messageRoutes from './routes/messageRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.locals.formatDate = (date) => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);

app.get('/healthz', (req, res) => {
  const dbReady = mongoose.connection.readyState === 1;
  res.status(dbReady ? 200 : 503).json({
    ok: dbReady,
    db: dbReady ? 'connected' : 'disconnected',
  });
});

app.use(express.json({ limit: '20kb' }));
app.use(express.urlencoded({ extended: true, limit: '20kb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use(methodOverride('_method'));
const sessionMiddleware = session({
  name: 'frame.sid',
  secret: process.env.SESSION_SECRET || 'development-only-change-me',
  resave: false,
  saveUninitialized: false,
  store: mongoose.connection.readyState === 1
    ? MongoStore.create({ client: mongoose.connection.getClient() })
    : (process.env.MONGODB_URI ? MongoStore.create({ mongoUrl: process.env.MONGODB_URI }) : undefined),
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 7 * 24 * 60 * 60 * 1000 }
});

app.set('sessionMiddleware', sessionMiddleware);
app.use(sessionMiddleware);
app.use(flash);

app.use(async (req, res, next) => {
  try {
    res.locals.currentUser = req.session.user || null;
    res.locals.notice = req.session.notice || null;
    delete req.session.notice;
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
        res.locals.currentUser = null;
        res.locals.unreadNotificationCount = 0;
        res.locals.unreadMessageCount = 0;
        req.session.notice = {
          type: 'error',
          text: 'Your session expired because your password was changed. Please sign in again.',
        };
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

app.use('/', authRoutes);
app.use('/', feedRoutes);
app.use('/', profileRoutes);
app.use('/posts', postRoutes);
app.use('/messages', messageRoutes);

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

app.use((req, res) => res.status(404).render('error', { title: 'Page not found', message: 'That page wandered off. Let’s get you back to the feed.' }));
app.use((error, req, res, next) => {
  console.error(error);
  if (
    error.name === 'MulterError' ||
    error.message?.startsWith('Please choose') ||
    isImageKitError(error)
  ) {
    req.session.notice = {
      type: 'error',
      text: isImageKitError(error)
        ? 'We could not upload your media right now. Please check your ImageKit configuration and try again.'
        : getUploadErrorMessage(error),
    };
    return res.redirect(req.get('referer') || '/');
  }
  res.status(error.status || 500).render('error', { title: 'Something went wrong', message: error.message || 'Please try again in a moment.' });
});

export default app;
