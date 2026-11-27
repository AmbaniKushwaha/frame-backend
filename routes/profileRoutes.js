import { Router } from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Post from '../models/Post.js';
import Notification from '../models/Notification.js';
import requireAuth from '../middleware/requireAuth.js';
import upload from '../middleware/upload.js';
import { uploadImageToImageKit, deleteImageFromImageKit } from '../config/imagekit.js';

const router = Router();
const VALID_THEMES = new Set(['light', 'dark', 'system']);

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

router.get('/profile/edit', requireAuth, async (req, res, next) => {
  try { const user = await User.findById(req.session.user.id); res.render('profile/edit', { title: 'Edit profile', user }); }
  catch (error) { next(error); }
});

router.post('/profile/edit', requireAuth, upload.single('avatar'), async (req, res, next) => {
  let uploadedAsset = null;
  try {
    const updates = { name: req.body.name?.trim(), bio: req.body.bio?.trim() };
    if (!updates.name || updates.name.length > 60) { req.flash('error', 'Please enter a name under 60 characters.'); return res.redirect('/profile/edit'); }
    if (updates.bio?.length > 160) { req.flash('error', 'Your bio can be up to 160 characters.'); return res.redirect('/profile/edit'); }

    const existingUser = await User.findById(req.session.user.id);
    if (!existingUser) {
      return res.status(404).render('error', { title: 'Profile not found', message: 'We couldn’t find your account.' });
    }
    const previousAvatarFileId = existingUser.avatarFileId;

    if (req.file) {
      uploadedAsset = await uploadImageToImageKit(req.file, '/frame/avatars');
      updates.avatar = uploadedAsset.url;
      updates.avatarFileId = uploadedAsset.fileId;
    }

    const user = await User.findByIdAndUpdate(req.session.user.id, updates, { new: true, runValidators: true });
    req.session.user = { id: user.id, name: user.name, username: user.username, avatar: user.avatar, theme: user.theme || 'dark' };

    if (uploadedAsset && previousAvatarFileId && previousAvatarFileId !== uploadedAsset.fileId) {
      await deleteImageFromImageKit(previousAvatarFileId);
    }

    req.flash('success', 'Your profile has been updated.');
    res.redirect(`/users/${user.username}`);
  } catch (error) {
    if (uploadedAsset?.fileId) {
      await deleteImageFromImageKit(uploadedAsset.fileId);
    }
    next(error);
  }
});

router.get('/search', requireAuth, async (req, res, next) => {
  try {
    const query = req.query.q?.trim() || '';
    const normalized = query.replace(/^@+/, '').toLowerCase();
    const users = normalized
      ? await User.find({ username: { $regex: escapeRegex(normalized), $options: 'i' } })
        .sort({ username: 1 })
        .limit(30)
        .select('name username avatar bio')
      : [];
    res.render('profile/search', { title: 'Search', query, users });
  } catch (error) {
    next(error);
  }
});

router.get('/settings', requireAuth, async (req, res, next) => {
  try {
    const user = await User.findById(req.session.user.id).select('name username theme');
    if (!user) {
      return res.status(404).render('error', { title: 'Profile not found', message: 'We couldn’t find your account.' });
    }
    req.session.user.theme = user.theme || 'dark';
    res.render('profile/settings', { title: 'Settings', user });
  } catch (error) {
    next(error);
  }
});

router.post('/settings/password', requireAuth, async (req, res, next) => {
  try {
    const { currentPassword = '', newPassword = '', confirmPassword = '' } = req.body;
    if (!currentPassword || !newPassword || !confirmPassword) {
      req.flash('error', 'Please complete all password fields.');
      return res.redirect('/settings');
    }

    const user = await User.findById(req.session.user.id);
    if (!user) {
      return res.status(404).render('error', { title: 'Profile not found', message: 'We couldn’t find your account.' });
    }

    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      req.flash('error', 'Your current password wasn’t recognised.');
      return res.redirect('/settings');
    }
    if (newPassword.length < 8) {
      req.flash('error', 'Your new password needs at least 8 characters.');
      return res.redirect('/settings');
    }
    if (newPassword !== confirmPassword) {
      req.flash('error', 'New passwords do not match.');
      return res.redirect('/settings');
    }

    user.passwordHash = await bcrypt.hash(newPassword, 12);
    await user.save();

    req.flash('success', 'Your password has been updated.');
    res.redirect('/settings');
  } catch (error) {
    next(error);
  }
});

router.post('/settings/theme', requireAuth, async (req, res, next) => {
  try {
    const theme = req.body.theme?.trim().toLowerCase();
    if (!VALID_THEMES.has(theme)) {
      req.flash('error', 'Please choose light, dark, or system theme.');
      return res.redirect('/settings');
    }

    const user = await User.findByIdAndUpdate(
      req.session.user.id,
      { theme },
      { new: true, runValidators: true },
    );
    if (!user) {
      return res.status(404).render('error', { title: 'Profile not found', message: 'We couldn’t find your account.' });
    }

    req.session.user.theme = user.theme;
    req.flash('success', 'Your theme preference has been saved.');
    res.redirect('/settings');
  } catch (error) {
    next(error);
  }
});

router.get('/notifications', requireAuth, async (req, res, next) => {
  try {
    const rawNotifications = await Notification.find({ recipient: req.session.user.id })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate('actor', 'name username avatar')
      .populate('post', 'mediaType image images video caption');

    const notifications = rawNotifications.filter((item) => item.actor && item.post);
    res.render('profile/notifications', { title: 'Notifications', notifications });
  } catch (error) {
    next(error);
  }
});

router.post('/notifications/read-all', requireAuth, async (req, res, next) => {
  try {
    await Notification.updateMany(
      { recipient: req.session.user.id, read: false },
      { read: true },
    );
    if (req.headers['x-requested-with'] === 'fetch' || req.accepts(['html', 'json']) === 'json') {
      return res.json({ unreadCount: 0 });
    }
    req.flash('success', 'All notifications marked as read.');
    res.redirect('/notifications');
  } catch (error) {
    next(error);
  }
});

router.post('/notifications/:id/read', requireAuth, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Notification not found.' });
    }
    const updated = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.session.user.id },
      { read: true },
      { new: true },
    );
    if (!updated) {
      return res.status(404).json({ error: 'Notification not found.' });
    }
    const unreadCount = await Notification.countDocuments({
      recipient: req.session.user.id,
      read: false,
    });
    if (req.headers['x-requested-with'] === 'fetch' || req.accepts(['html', 'json']) === 'json') {
      return res.json({ read: true, unreadCount });
    }
    res.redirect('/notifications');
  } catch (error) {
    next(error);
  }
});

router.get('/users/:username', requireAuth, async (req, res, next) => {
  try {
    const user = await User.findOne({ username: req.params.username.toLowerCase() });
    if (!user) return res.status(404).render('error', { title: 'Profile not found', message: 'We couldn’t find that person. Try another username.' });
    const posts = await Post.find({ author: user._id })
      .sort({ createdAt: -1 })
      .populate('likes', 'name username avatar')
      .populate('comments.author', 'name username avatar');
    const totalPhotos = posts.reduce((sum, post) => sum + post.photos.length, 0);
    res.render('profile/show', { title: `${user.name} on Frame`, user, posts, totalPhotos, isOwnProfile: user.id === req.session.user.id });
  } catch (error) { next(error); }
});
export default router;
