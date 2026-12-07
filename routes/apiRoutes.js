import { Router } from 'express';
import requireAuth from '../middleware/requireAuth.js';
import { ensureCsrfToken } from '../middleware/security.js';
import { getGoogleClientId } from '../config/googleAuth.js';
import authRoutes, { handleGoogleAuth } from './authRoutes.js';
import { getFeedData, getReelsData } from './feedRoutes.js';
import postRoutes from './postRoutes.js';
import profileRoutes from './profileRoutes.js';
import messageRoutes from './messageRoutes.js';

const router = Router();

router.use((req, _res, next) => {
  req.isApi = true;
  next();
});

router.get('/auth/csrf', (req, res) => {
  res.json({
    csrfToken: req.session?.user ? ensureCsrfToken(req) : null,
  });
});

router.get('/auth/me', (req, res) => {
  res.json({
    user: res.locals.currentUser || null,
    unreadNotificationCount: res.locals.unreadNotificationCount || 0,
    unreadMessageCount: res.locals.unreadMessageCount || 0,
    googleClientId: getGoogleClientId(),
    csrfToken: res.locals.currentUser ? ensureCsrfToken(req) : null,
  });
});

router.post('/auth/google', handleGoogleAuth);
router.use('/auth', authRoutes);

router.get('/feed', requireAuth, async (req, res, next) => {
  try {
    const { serializedPosts, people } = await getFeedData(
      req.session.user.id,
      req.app.locals.formatDate,
    );
    res.json({ posts: serializedPosts, people });
  } catch (error) {
    next(error);
  }
});

router.get('/reels', requireAuth, async (req, res, next) => {
  try {
    const { serializedReels } = await getReelsData(
      req.session.user.id,
      req.app.locals.formatDate,
    );
    res.json({ reels: serializedReels });
  } catch (error) {
    next(error);
  }
});

router.use('/posts', postRoutes);
router.use('/messages', messageRoutes);
router.use('/', profileRoutes);

router.use((_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

export default router;
