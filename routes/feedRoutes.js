import { Router } from 'express';
import Post from '../models/Post.js';
import User from '../models/User.js';
import requireAuth from '../middleware/requireAuth.js';

const router = Router();

router.get('/', async (req, res, next) => {
  if (!req.session.user) {
    return res.redirect('/register');
  }
  try {
    const [posts, people, viewer] = await Promise.all([
      Post.find()
        .sort({ createdAt: -1 })
        .limit(50)
        .populate('author', 'name username avatar')
        .populate('likes', 'name username avatar')
        .populate('comments.author', 'name username avatar'),
      User.find({ _id: { $ne: req.session.user.id } }).sort({ createdAt: -1 }).limit(5).select('name username avatar'),
      User.findById(req.session.user.id).select('following'),
    ]);
    const followingIds = new Set((viewer?.following || []).map((id) => id.toString()));
    res.render('feed/index', { title: 'Your feed', posts, people, followingIds });
  } catch (error) { next(error); }
});

router.get('/reels', requireAuth, async (req, res, next) => {
  try {
    const [reels, viewer] = await Promise.all([
      Post.find({ mediaType: 'video', video: { $ne: '' } })
        .sort({ createdAt: -1 })
        .limit(50)
        .populate('author', 'name username avatar')
        .populate('likes', 'name username avatar')
        .populate('comments.author', 'name username avatar'),
      User.findById(req.session.user.id).select('following'),
    ]);
    const followingIds = new Set((viewer?.following || []).map((id) => id.toString()));
    res.render('feed/reels', { title: 'Reels', reels, followingIds });
  } catch (error) { next(error); }
});

export default router;
