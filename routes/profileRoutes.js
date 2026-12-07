import { Router } from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Post from '../models/Post.js';
import Notification from '../models/Notification.js';
import requireAuth from '../middleware/requireAuth.js';
import { requireMultipartCsrf } from '../middleware/security.js';
import upload from '../middleware/upload.js';
import { uploadImageToImageKit, deleteImageFromImageKit } from '../config/imagekit.js';
import { getEmailStatus, redactEmailSecrets, sendPasswordChangedEmail } from '../config/email.js';
import { serializePost } from './postRoutes.js';

const router = Router();
const VALID_THEMES = new Set(['light', 'dark', 'system']);

const asString = (value) => (typeof value === 'string' ? value : '');
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

router.post('/profile/edit', requireAuth, upload.single('avatar'), requireMultipartCsrf, async (req, res, next) => {
  let uploadedAsset = null;
  try {
    const updates = {
      name: asString(req.body?.name).trim(),
      bio: asString(req.body?.bio).trim(),
    };
    if (!updates.name || updates.name.length > 60) {
      return res.status(400).json({ error: 'Please enter a name under 60 characters.' });
    }
    if (updates.bio.length > 160) {
      return res.status(400).json({ error: 'Your bio can be up to 160 characters.' });
    }

    const existingUser = await User.findById(req.session.user.id);
    if (!existingUser) {
      return res.status(404).json({ error: 'We couldn’t find your account.' });
    }
    const previousAvatarFileId = existingUser.avatarFileId;

    if (req.file) {
      uploadedAsset = await uploadImageToImageKit(req.file, '/frame/avatars');
      updates.avatar = uploadedAsset.url;
      updates.avatarFileId = uploadedAsset.fileId;
    }

    const user = await User.findByIdAndUpdate(req.session.user.id, updates, { new: true, runValidators: true });
    req.session.user = {
      id: user.id,
      name: user.name,
      username: user.username,
      avatar: user.avatar,
      theme: user.theme || 'dark',
      sessionVersion: user.sessionVersion || 0,
    };

    if (uploadedAsset && previousAvatarFileId && previousAvatarFileId !== uploadedAsset.fileId) {
      await deleteImageFromImageKit(previousAvatarFileId);
    }

    return res.json({ user: req.session.user, message: 'Your profile has been updated.' });
  } catch (error) {
    if (uploadedAsset?.fileId) {
      await deleteImageFromImageKit(uploadedAsset.fileId);
    }
    next(error);
  }
});

router.get('/search', requireAuth, async (req, res, next) => {
  try {
    const query = asString(req.query?.q).trim();
    const normalized = query.replace(/^@+/, '').toLowerCase();
    const users = normalized
      ? await User.find({ username: { $regex: escapeRegex(normalized), $options: 'i' } })
        .sort({ username: 1 })
        .limit(30)
        .select('name username avatar bio')
      : [];
    return res.json({
      query,
      users: users.map((u) => ({
        id: u.id || u._id?.toString() || '',
        name: u.name,
        username: u.username,
        avatar: u.avatar || '',
        bio: u.bio || '',
      })),
    });
  } catch (error) {
    next(error);
  }
});

router.get('/settings', requireAuth, async (req, res, next) => {
  try {
    const user = await User.findById(req.session.user.id).select('name username theme');
    if (!user) {
      return res.status(404).json({ error: 'We couldn’t find your account.' });
    }
    req.session.user.theme = user.theme || 'dark';
    return res.json({
      user: { id: user.id, name: user.name, username: user.username, theme: user.theme || 'dark' },
    });
  } catch (error) {
    next(error);
  }
});

router.post('/settings/password', requireAuth, async (req, res, next) => {
  try {
    const currentPassword = asString(req.body?.currentPassword);
    const newPassword = asString(req.body?.newPassword);
    const confirmPassword = asString(req.body?.confirmPassword);
    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.status(400).json({ error: 'Please complete all password fields.' });
    }

    const user = await User.findById(req.session.user.id);
    if (!user) {
      return res.status(404).json({ error: 'We couldn’t find your account.' });
    }

    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      return res.status(400).json({ error: 'Your current password wasn’t recognised.' });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ error: 'Your new password needs at least 8 characters.' });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'New passwords do not match.' });
    }

    user.passwordHash = await bcrypt.hash(newPassword, 12);
    user.sessionVersion = (user.sessionVersion || 0) + 1;
    await user.save();
    req.session.user.sessionVersion = user.sessionVersion;

    let successMsg = 'Your password has been updated.';
    const emailStatus = getEmailStatus();
    if (!emailStatus.configured) {
      console.warn(
        `Password change confirmation email skipped: SMTP settings missing (${emailStatus.missing.join(', ')}).`,
      );
      successMsg = 'Your password has been updated. Confirmation email could not be sent because email delivery is not configured.';
    } else {
      try {
        await sendPasswordChangedEmail({ to: user.email, name: user.name });
        successMsg = 'Your password has been updated. A security confirmation email has been sent.';
      } catch (mailError) {
        console.error(
          'Failed to send password change confirmation email:',
          redactEmailSecrets(mailError?.message || 'Delivery error'),
        );
        successMsg = 'Your password has been updated, though we could not send the confirmation email right now.';
      }
    }
    return res.json({ message: successMsg });
  } catch (error) {
    next(error);
  }
});

router.post('/settings/theme', requireAuth, async (req, res, next) => {
  try {
    const theme = asString(req.body?.theme).trim().toLowerCase();
    if (!VALID_THEMES.has(theme)) {
      return res.status(400).json({ error: 'Please choose light, dark, or system theme.' });
    }

    const user = await User.findByIdAndUpdate(
      req.session.user.id,
      { theme },
      { new: true, runValidators: true },
    );
    if (!user) {
      return res.status(404).json({ error: 'We couldn’t find your account.' });
    }

    req.session.user.theme = user.theme;
    return res.json({ theme: user.theme, message: 'Your theme preference has been saved.' });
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

    const notifications = rawNotifications.filter(
      (item) => item.actor && (item.type === 'follow' || item.type === 'message' || item.post),
    );
    return res.json({
      notifications: notifications.map((item) => {
        const postId = item.post?._id?.toString() || '';
        const targetUrl =
          item.type === 'follow'
            ? `/users/${encodeURIComponent(item.actor.username)}`
            : item.type === 'message'
              ? (item.conversation ? `/messages/${item.conversation.toString()}` : '/messages')
              : (postId ? `/posts/${postId}` : '/');
        return {
          id: item._id.toString(),
          type: item.type,
          read: Boolean(item.read),
          commentText: item.commentText || '',
          conversation: item.conversation?.toString() || null,
          targetUrl,
          createdAt: item.createdAt,
          date: req.app.locals.formatDate(item.createdAt),
          actor: {
            id: item.actor.id || item.actor._id?.toString() || '',
            name: item.actor.name,
            username: item.actor.username,
            avatar: item.actor.avatar || '',
          },
          post: item.post
            ? {
                id: postId,
                mediaType: item.post.mediaType,
                thumb: item.post.mediaType === 'video' ? item.post.video : (item.post.images?.[0] || item.post.image || ''),
              }
            : null,
        };
      }),
    });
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
    return res.json({ unreadCount: 0 });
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
    return res.json({ read: true, unreadCount });
  } catch (error) {
    next(error);
  }
});

const serializeFollowUsers = (users = []) => {
  const seen = new Set();
  const result = [];
  for (const item of users) {
    if (!item || typeof item !== 'object' || !item.username) continue;
    const id = item.id || item._id?.toString() || '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push({
      id,
      name: item.name,
      username: item.username,
      avatar: item.avatar || '',
    });
  }
  return result;
};

router.post('/users/:username/follow', requireAuth, async (req, res, next) => {
  try {
    const actorId = req.session.user.id;
    const targetUser = await User.findOne({ username: req.params.username.toLowerCase() });
    if (!targetUser) {
      return res.status(404).json({ error: 'Profile not found.' });
    }

    if (targetUser._id.toString() === actorId) {
      return res.status(400).json({ error: 'You cannot follow your own account.' });
    }

    const actorUser = await User.findById(actorId);
    if (!actorUser) {
      return res.status(404).json({ error: 'Account not found.' });
    }

    const alreadyFollowing = (targetUser.followers || []).some(
      (id) => id.toString() === actorId,
    );

    if (alreadyFollowing) {
      await Promise.all([
        User.updateOne({ _id: targetUser._id }, { $pull: { followers: actorId } }),
        User.updateOne({ _id: actorId }, { $pull: { following: targetUser._id } }),
      ]);
      await Notification.deleteOne({
        recipient: targetUser._id,
        actor: actorId,
        type: 'follow',
      });
    } else {
      await Promise.all([
        User.updateOne({ _id: targetUser._id }, { $addToSet: { followers: actorId } }),
        User.updateOne({ _id: actorId }, { $addToSet: { following: targetUser._id } }),
      ]);
      await Notification.findOneAndUpdate(
        { recipient: targetUser._id, actor: actorId, type: 'follow' },
        { post: null, commentId: null, commentText: '', read: false },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
    }

    const refreshed = await User.findById(targetUser._id)
      .populate('followers', 'name username avatar')
      .populate('following', 'name username avatar');
    const followers = serializeFollowUsers(refreshed?.followers || []);
    const followingList = serializeFollowUsers(refreshed?.following || []);

    return res.json({
      following: !alreadyFollowing,
      followersCount: followers.length,
      followingCount: followingList.length,
      followers,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/users/:username/followers', requireAuth, async (req, res, next) => {
  try {
    const user = await User.findOne({ username: req.params.username.toLowerCase() })
      .populate('followers', 'name username avatar');
    if (!user) return res.status(404).json({ error: 'Profile not found.' });
    const users = serializeFollowUsers(user.followers);
    res.json({ users, count: users.length });
  } catch (error) {
    next(error);
  }
});

router.get('/users/:username/following', requireAuth, async (req, res, next) => {
  try {
    const user = await User.findOne({ username: req.params.username.toLowerCase() })
      .populate('following', 'name username avatar');
    if (!user) return res.status(404).json({ error: 'Profile not found.' });
    const users = serializeFollowUsers(user.following);
    res.json({ users, count: users.length });
  } catch (error) {
    next(error);
  }
});

router.get('/users/:username', requireAuth, async (req, res, next) => {
  try {
    const user = await User.findOne({ username: req.params.username.toLowerCase() })
      .populate('followers', 'name username avatar')
      .populate('following', 'name username avatar');
    if (!user) {
      return res.status(404).json({ error: 'Profile not found.' });
    }
    const posts = await Post.find({ author: user._id })
      .sort({ createdAt: -1 })
      .populate('likes', 'name username avatar')
      .populate('comments.author', 'name username avatar');
    const totalPhotos = posts.reduce((sum, post) => sum + post.photos.length, 0);
    const followersList = serializeFollowUsers(user.followers);
    const followingList = serializeFollowUsers(user.following);
    const isOwnProfile = user.id === req.session.user.id;
    const isFollowing = !isOwnProfile && followersList.some((item) => item.id === req.session.user.id);
    const followingIds = isFollowing ? new Set([user.id]) : new Set();

    return res.json({
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        avatar: user.avatar || '',
        bio: user.bio || '',
        createdAt: user.createdAt,
      },
      posts: posts.map((p) => serializePost(p, req.session.user.id, followingIds, req.app.locals.formatDate)),
      totalPhotos,
      followersList,
      followingList,
      isOwnProfile,
      isFollowing,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
