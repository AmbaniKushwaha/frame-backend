import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import mongoose from 'mongoose';
import Post from '../models/Post.js';
import Notification from '../models/Notification.js';
import User from '../models/User.js';
import requireAuth from '../middleware/requireAuth.js';
import {
  MAX_POST_PHOTOS,
  MAX_IMAGE_SIZE,
  MAX_VIDEO_SIZE,
  MAX_VIDEO_SIZE_MB,
  ALLOWED_IMAGE_TYPES,
  ALLOWED_VIDEO_TYPES,
  postMediaUpload,
} from '../middleware/upload.js';
import { MAX_VIDEO_DURATION_SECONDS, validateVideoDuration } from '../middleware/video.js';
import {
  uploadImageToImageKit,
  uploadImagesToImageKit,
  deleteImageFromImageKit,
  deleteImagesFromImageKit,
} from '../config/imagekit.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const legacyUploadDirectory = path.join(__dirname, '..', 'uploads');
const router = Router();
const uploadFields = postMediaUpload.fields([
  { name: 'images', maxCount: MAX_POST_PHOTOS },
  { name: 'video', maxCount: 1 },
]);

const wantsJson = (req) =>
  req.headers['x-requested-with'] === 'fetch' ||
  req.accepts(['html', 'json']) === 'json';

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
};

const cleanupUnreferencedImageKitFiles = async (postId, candidateFileIds = []) => {
  const removable = [];
  for (const fileId of candidateFileIds) {
    if (!fileId) continue;
    const stillUsed = await Post.exists({
      _id: { $ne: postId },
      $or: [{ 'imageAssets.fileId': fileId }, { videoFileId: fileId }],
    });
    if (!stillUsed) removable.push(fileId);
  }
  await deleteImagesFromImageKit(removable);
};

const validateImageBatch = (files) => {
  for (const file of files) {
    if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) {
      return 'Please choose JPEG, PNG, WebP, or GIF images.';
    }
    if (file.size > MAX_IMAGE_SIZE) {
      return 'Images must be 8 MB or smaller.';
    }
  }
  return '';
};

const validateVideoUpload = (file) => {
  if (!ALLOWED_VIDEO_TYPES.has(file.mimetype)) {
    return { error: 'Please choose an MP4 or WebM video.' };
  }
  if (file.size > MAX_VIDEO_SIZE) {
    return { error: `Videos must be ${MAX_VIDEO_SIZE_MB} MB or smaller.` };
  }
  try {
    const duration = validateVideoDuration(file, MAX_VIDEO_DURATION_SECONDS);
    return { duration };
  } catch (error) {
    return { error: error.message };
  }
};

const requirePostOwner = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Post not found.' })
        : res.status(404).render('error', { title: 'Post not found', message: 'We couldn’t find that post.' });
    }
    const post = await Post.findById(req.params.id);
    if (!post) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Post not found.' })
        : res.status(404).render('error', { title: 'Post not found', message: 'We couldn’t find that post.' });
    }
    if (post.author.toString() !== req.session.user.id) {
      return wantsJson(req)
        ? res.status(403).json({ error: 'You can only modify your own posts.' })
        : res.status(403).render('error', { title: 'Access denied', message: 'You can only modify your own posts.' });
    }
    req.post = post;
    next();
  } catch (error) {
    next(error);
  }
};

const inFlightSubmissions = new Map();

router.get('/new', requireAuth, (req, res) => {
  const initialMode = req.query.type === 'video' ? 'video' : 'image';
  res.render('posts/new', {
    title: 'Create a post',
    initialMode,
    submissionToken: crypto.randomUUID(),
  });
});

router.post('/', requireAuth, uploadFields, async (req, res, next) => {
  const userId = req.session.user.id;
  const rawToken = typeof req.body?.submissionToken === 'string' ? req.body.submissionToken.trim() : '';
  const submissionToken = /^[a-zA-Z0-9_-]{8,128}$/.test(rawToken) ? rawToken : '';
  const lockKey = submissionToken ? `${userId}:${submissionToken}` : '';

  if (lockKey && inFlightSubmissions.has(lockKey)) {
    try {
      const outcome = await inFlightSubmissions.get(lockKey);
      if (outcome?.redirectUrl) {
        if (outcome.flashText) req.flash('success', outcome.flashText);
        return res.redirect(outcome.redirectUrl);
      }
      return res.redirect('/');
    } catch (error) {
      return next(error);
    }
  }

  let uploadedAssets = [];
  let uploadedVideoAsset = null;
  let resolveSubmission;
  let rejectSubmission;

  if (lockKey) {
    const promise = new Promise((resolve, reject) => {
      resolveSubmission = resolve;
      rejectSubmission = reject;
    });
    inFlightSubmissions.set(lockKey, promise);
  }

  try {
    if (submissionToken) {
      const existingPost = await Post.findOne({ author: userId, submissionId: submissionToken })
        .select('mediaType');
      if (existingPost) {
        const redirectUrl = existingPost.mediaType === 'video' ? '/reels' : '/';
        const flashText = existingPost.mediaType === 'video'
          ? 'Your reel is out in the world.'
          : 'Your post is already published.';
        resolveSubmission?.({ redirectUrl, flashText });
        req.flash('success', flashText);
        return res.redirect(redirectUrl);
      }
    }

    const imageFiles = req.files?.images || [];
    const videoFiles = req.files?.video || [];

    if (imageFiles.length && videoFiles.length) {
      resolveSubmission?.({ redirectUrl: '/posts/new' });
      req.flash('error', 'Please choose either photos or one short video per post.');
      return res.redirect('/posts/new');
    }
    if (!imageFiles.length && !videoFiles.length) {
      resolveSubmission?.({ redirectUrl: '/posts/new' });
      req.flash('error', 'Choose photos or a short video to share.');
      return res.redirect('/posts/new');
    }

    const caption = req.body.caption?.trim() || '';
    if (caption.length > 500) {
      const target = videoFiles.length ? '/posts/new?type=video' : '/posts/new';
      resolveSubmission?.({ redirectUrl: target });
      req.flash('error', 'Captions can be up to 500 characters.');
      return res.redirect(target);
    }

    if (videoFiles.length) {
      const videoFile = videoFiles[0];
      const { duration, error } = validateVideoUpload(videoFile);
      if (error) {
        resolveSubmission?.({ redirectUrl: '/posts/new?type=video' });
        req.flash('error', error);
        return res.redirect('/posts/new?type=video');
      }

      uploadedVideoAsset = await uploadImageToImageKit(videoFile, '/frame/videos');
      await Post.create({
        author: userId,
        mediaType: 'video',
        video: uploadedVideoAsset.url,
        videoFileId: uploadedVideoAsset.fileId,
        videoDuration: Math.round(duration * 10) / 10,
        caption,
        ...(submissionToken ? { submissionId: submissionToken } : {}),
      });
      const flashText = 'Your reel is out in the world.';
      resolveSubmission?.({ redirectUrl: '/reels', flashText });
      req.flash('success', flashText);
      return res.redirect('/reels');
    }

    const imageError = validateImageBatch(imageFiles);
    if (imageError) {
      resolveSubmission?.({ redirectUrl: '/posts/new' });
      req.flash('error', imageError);
      return res.redirect('/posts/new');
    }

    uploadedAssets = await uploadImagesToImageKit(imageFiles, '/frame/posts');
    const images = uploadedAssets.map((asset) => asset.url);

    await Post.create({
      author: userId,
      mediaType: 'image',
      image: images[0],
      images,
      imageAssets: uploadedAssets,
      caption,
      ...(submissionToken ? { submissionId: submissionToken } : {}),
    });
    const flashText = images.length === 1 ? 'Your photo is out in the world.' : 'Your photos are out in the world.';
    resolveSubmission?.({ redirectUrl: '/', flashText });
    req.flash('success', flashText);
    res.redirect('/');
  } catch (error) {
    await deleteImagesFromImageKit(uploadedAssets.map((asset) => asset.fileId));
    if (uploadedVideoAsset?.fileId) await deleteImageFromImageKit(uploadedVideoAsset.fileId);

    if (error?.code === 11000 && submissionToken) {
      const existingPost = await Post.findOne({ author: userId, submissionId: submissionToken })
        .select('mediaType');
      if (existingPost) {
        const redirectUrl = existingPost.mediaType === 'video' ? '/reels' : '/';
        resolveSubmission?.({ redirectUrl });
        return res.redirect(redirectUrl);
      }
    }

    rejectSubmission?.(error);
    next(error);
  } finally {
    if (lockKey) inFlightSubmissions.delete(lockKey);
  }
});

router.get('/:id/edit', requireAuth, requirePostOwner, (req, res) => {
  res.render('posts/edit', { title: 'Edit post', post: req.post });
});

router.put('/:id', requireAuth, requirePostOwner, uploadFields, async (req, res, next) => {
  const editUrl = `/posts/${req.post.id}/edit`;
  let uploadedAssets = [];
  let uploadedVideoAsset = null;
  try {
    const caption = req.body.caption?.trim() || '';
    if (caption.length > 500) {
      req.flash('error', 'Captions can be up to 500 characters.');
      return res.redirect(editUrl);
    }

    const imageFiles = req.files?.images || [];
    const videoFiles = req.files?.video || [];

    if (req.post.isVideo) {
      if (imageFiles.length) {
        req.flash('error', 'Video posts can only be updated with a replacement MP4 or WebM video.');
        return res.redirect(editUrl);
      }

      const previousVideoFileId = req.post.videoFileId;
      if (videoFiles.length) {
        const videoFile = videoFiles[0];
        const { duration, error } = validateVideoUpload(videoFile);
        if (error) {
          req.flash('error', error);
          return res.redirect(editUrl);
        }
        uploadedVideoAsset = await uploadImageToImageKit(videoFile, '/frame/videos');
        req.post.video = uploadedVideoAsset.url;
        req.post.videoFileId = uploadedVideoAsset.fileId;
        req.post.videoDuration = Math.round(duration * 10) / 10;
      }

      req.post.caption = caption;
      await req.post.save();

      if (uploadedVideoAsset && previousVideoFileId && previousVideoFileId !== uploadedVideoAsset.fileId) {
        await cleanupUnreferencedImageKitFiles(req.post._id, [previousVideoFileId]);
      }

      req.flash('success', 'Your post has been updated.');
      return res.redirect('/reels');
    }

    if (videoFiles.length) {
      req.flash('error', 'Photo posts can only be updated with photos.');
      return res.redirect(editUrl);
    }

    const imageError = validateImageBatch(imageFiles);
    if (imageError) {
      req.flash('error', imageError);
      return res.redirect(editUrl);
    }

    const currentPhotos = req.post.photos;
    const currentPhotoSet = new Set(currentPhotos);
    const rawKept = req.body.keptImages;
    const requestedKept = Array.isArray(rawKept)
      ? rawKept
      : (typeof rawKept === 'string' && rawKept ? [rawKept] : []);

    const keptImages = [];
    const seenKept = new Set();
    for (const img of requestedKept) {
      if (currentPhotoSet.has(img) && !seenKept.has(img)) {
        seenKept.add(img);
        keptImages.push(img);
      }
    }

    const totalCount = keptImages.length + imageFiles.length;
    if (!totalCount) {
      req.flash('error', 'A post needs at least one photo.');
      return res.redirect(editUrl);
    }
    if (totalCount > MAX_POST_PHOTOS) {
      req.flash('error', `You can upload up to ${MAX_POST_PHOTOS} photos per post.`);
      return res.redirect(editUrl);
    }

    uploadedAssets = await uploadImagesToImageKit(imageFiles, '/frame/posts');
    const existingAssets = req.post.imageAssets || [];
    const assetByUrl = new Map(existingAssets.map((asset) => [asset.url, asset.fileId]));

    const keptAssets = keptImages
      .filter((url) => assetByUrl.has(url))
      .map((url) => ({ url, fileId: assetByUrl.get(url) }));

    const nextImages = [...keptImages, ...uploadedAssets.map((asset) => asset.url)];
    const nextAssets = [...keptAssets, ...uploadedAssets];
    const keptSet = new Set(keptImages);
    const removedFileIds = existingAssets
      .filter((asset) => !keptSet.has(asset.url))
      .map((asset) => asset.fileId);

    req.post.images = nextImages;
    req.post.image = nextImages[0];
    req.post.imageAssets = nextAssets;
    req.post.caption = caption;
    await req.post.save();

    await cleanupUnreferencedImageKitFiles(req.post._id, removedFileIds);
    req.flash('success', 'Your post has been updated.');
    res.redirect('/');
  } catch (error) {
    await deleteImagesFromImageKit(uploadedAssets.map((asset) => asset.fileId));
    if (uploadedVideoAsset?.fileId) await deleteImageFromImageKit(uploadedVideoAsset.fileId);
    next(error);
  }
});

const getDeleteRedirectTarget = (req, post) => {
  const fallback = post.isVideo ? '/reels' : '/';
  const referer = req.get('referer');
  if (!referer) return fallback;
  try {
    const refUrl = new URL(referer, 'http://localhost');
    const postId = post.id || post._id.toString();
    if (
      refUrl.pathname === `/posts/${postId}` ||
      refUrl.pathname === `/posts/${postId}/edit`
    ) {
      return fallback;
    }
    return `${refUrl.pathname}${refUrl.search}`;
  } catch {
    return fallback;
  }
};

router.delete('/:id', requireAuth, requirePostOwner, async (req, res, next) => {
  try {
    const post = req.post;
    const postId = post.id || post._id.toString();
    const isVideo = Boolean(post.isVideo || post.mediaType === 'video');
    const candidateFileIds = [];
    if (post.videoFileId) candidateFileIds.push(post.videoFileId);
    for (const asset of post.imageAssets || []) {
      if (asset?.fileId) candidateFileIds.push(asset.fileId);
    }
    const uniqueFileIds = [...new Set(candidateFileIds.filter(Boolean))];

    const deletedResult = await Post.deleteOne({ _id: post._id, author: req.session.user.id });
    if (!deletedResult?.deletedCount) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Post not found.' })
        : res.status(404).render('error', { title: 'Post not found', message: 'We couldn’t find that post.' });
    }

    await Notification.deleteMany({ post: post._id });
    await cleanupUnreferencedImageKitFiles(post._id, uniqueFileIds);

    const message = isVideo ? 'Your reel has been deleted.' : 'Your post has been deleted.';
    if (wantsJson(req)) {
      return res.json({
        deletedId: postId,
        mediaType: isVideo ? 'video' : 'image',
        message,
      });
    }

    req.flash('success', message);
    return res.redirect(getDeleteRedirectTarget(req, post));
  } catch (error) {
    next(error);
  }
});

const serializeLikedUsers = (likes = []) =>
  likes
    .filter((u) => u && typeof u === 'object' && u.username)
    .map((u) => ({
      id: u.id || u._id?.toString() || '',
      name: u.name,
      username: u.username,
      avatar: u.avatar || '',
    }));

router.post('/:id/like', requireAuth, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Post not found.' })
        : res.status(404).render('error', { title: 'Post not found', message: 'We couldn’t find that post.' });
    }
    const post = await Post.findById(req.params.id);
    if (!post) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Post not found.' })
        : res.status(404).render('error', { title: 'Post not found', message: 'We couldn’t find that post.' });
    }

    const userId = req.session.user.id;
    const alreadyLiked = post.likes.some((id) => id.toString() === userId);
    const updated = await (alreadyLiked
      ? Post.findByIdAndUpdate(post._id, { $pull: { likes: userId } }, { new: true })
      : Post.findByIdAndUpdate(post._id, { $addToSet: { likes: userId } }, { new: true })
    ).populate('likes', 'name username avatar');

    if (post.author.toString() !== userId) {
      if (!alreadyLiked) {
        await Notification.findOneAndUpdate(
          { recipient: post.author, actor: userId, post: post._id, type: 'like' },
          { $set: { read: false } },
          { upsert: true, new: true },
        );
      } else {
        await Notification.deleteOne({
          recipient: post.author,
          actor: userId,
          post: post._id,
          type: 'like',
        });
      }
    }

    const liked = !alreadyLiked;
    const likedUsers = serializeLikedUsers(updated.likes);
    const likesCount = updated.likes.length;

    if (wantsJson(req)) {
      return res.json({ liked, likesCount, likedUsers });
    }
    res.redirect(req.get('referer') || '/');
  } catch (error) {
    next(error);
  }
});

router.get('/:id/likes', requireAuth, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Post not found.' });
    }
    const post = await Post.findById(req.params.id).populate('likes', 'name username avatar');
    if (!post) {
      return res.status(404).json({ error: 'Post not found.' });
    }
    res.json({ likedUsers: serializeLikedUsers(post.likes) });
  } catch (error) {
    next(error);
  }
});

router.post('/:id/comments', requireAuth, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Post not found.' })
        : res.status(404).render('error', { title: 'Post not found', message: 'We couldn’t find that post.' });
    }
    const post = await Post.findById(req.params.id);
    if (!post) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Post not found.' })
        : res.status(404).render('error', { title: 'Post not found', message: 'We couldn’t find that post.' });
    }

    const text = req.body.text?.trim() || '';
    if (!text) {
      if (wantsJson(req)) return res.status(400).json({ error: 'Please enter a comment.' });
      req.flash('error', 'Please enter a comment.');
      return res.redirect(req.get('referer') || '/');
    }
    if (text.length > 300) {
      if (wantsJson(req)) return res.status(400).json({ error: 'Comments can be up to 300 characters.' });
      req.flash('error', 'Comments can be up to 300 characters.');
      return res.redirect(req.get('referer') || '/');
    }

    post.comments.push({ author: req.session.user.id, text });
    await post.save();
    const added = post.comments[post.comments.length - 1];

    if (post.author.toString() !== req.session.user.id) {
      await Notification.create({
        recipient: post.author,
        actor: req.session.user.id,
        post: post._id,
        type: 'comment',
        commentId: added._id,
        commentText: text.slice(0, 140),
      });
    }

    const comment = {
      id: added._id.toString(),
      text: added.text,
      date: req.app.locals.formatDate(added.createdAt || new Date()),
      canDelete: true,
      author: {
        id: req.session.user.id,
        name: req.session.user.name,
        username: req.session.user.username,
        avatar: req.session.user.avatar || '',
      },
    };

    if (wantsJson(req)) {
      return res.status(201).json({ comment, commentsCount: post.comments.length });
    }
    res.redirect(req.get('referer') || '/');
  } catch (error) {
    next(error);
  }
});

const handleDeleteComment = async (req, res, next) => {
  try {
    if (
      !mongoose.Types.ObjectId.isValid(req.params.id) ||
      !mongoose.Types.ObjectId.isValid(req.params.commentId)
    ) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Comment not found.' })
        : res.status(404).render('error', { title: 'Comment not found', message: 'We couldn’t find that comment.' });
    }

    const post = await Post.findById(req.params.id);
    if (!post) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Post not found.' })
        : res.status(404).render('error', { title: 'Post not found', message: 'We couldn’t find that post.' });
    }

    const comment = post.comments.id(req.params.commentId);
    if (!comment) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Comment not found.' })
        : res.status(404).render('error', { title: 'Comment not found', message: 'We couldn’t find that comment.' });
    }

    const userId = req.session.user.id;
    const canDelete =
      comment.author.toString() === userId ||
      post.author.toString() === userId;

    if (!canDelete) {
      return wantsJson(req)
        ? res.status(403).json({ error: 'You do not have permission to delete this comment.' })
        : res.status(403).render('error', { title: 'Access denied', message: 'You cannot delete that comment.' });
    }

    post.comments.pull({ _id: comment._id });
    await post.save();
    await Notification.deleteMany({ commentId: comment._id });

    if (wantsJson(req)) {
      return res.json({ deletedId: req.params.commentId, commentsCount: post.comments.length });
    }
    res.redirect(req.get('referer') || '/');
  } catch (error) {
    next(error);
  }
};

router.delete('/:id/comments/:commentId', requireAuth, handleDeleteComment);

router.get('/:id/download', requireAuth, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).render('error', { title: 'Post not found', message: 'We couldn’t find that post.' });
    }
    const post = await Post.findById(req.params.id).populate('author', 'username');
    if (!post) {
      return res.status(404).render('error', { title: 'Post not found', message: 'We couldn’t find that post.' });
    }

    const safeUsername = (post.author?.username || 'frame').replace(/[^a-z0-9_-]/gi, '') || 'frame';
    const shortId = post.id.slice(-6);
    let mediaUrl = '';
    let baseName = `frame-${safeUsername}-${shortId}`;

    if (post.isVideo) {
      mediaUrl = post.video;
      baseName = `${baseName}-reel`;
    } else {
      const photos = post.photos;
      const index = Number.parseInt(String(req.query.index ?? '0'), 10);
      if (!Number.isInteger(index) || index < 0 || index >= photos.length) {
        return res.status(404).render('error', { title: 'Photo not found', message: 'We couldn’t find that photo.' });
      }
      mediaUrl = photos[index];
      baseName = photos.length > 1 ? `${baseName}-photo-${index + 1}` : baseName;
    }

    if (mediaUrl.startsWith('/uploads/')) {
      const filePath = path.join(legacyUploadDirectory, path.basename(mediaUrl));
      try {
        await fs.access(filePath);
      } catch {
        return res.status(404).render('error', { title: 'Media not found', message: 'We couldn’t find that file.' });
      }
      const ext = path.extname(filePath).toLowerCase() || (post.isVideo ? '.mp4' : '.jpg');
      return res.download(filePath, `${baseName}${ext}`);
    }

    const parsed = new URL(mediaUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return res.status(400).render('error', { title: 'Invalid media', message: 'Unable to download this media file.' });
    }

    const upstream = await fetch(parsed.toString(), {
      signal: AbortSignal.timeout(20000),
    });
    if (!upstream.ok || !upstream.body) {
      return res.status(502).render('error', { title: 'Download unavailable', message: 'Could not retrieve that media file right now.' });
    }

    const contentType = upstream.headers.get('content-type')?.split(';')[0].trim() || '';
    const extFromPath = path.extname(parsed.pathname).toLowerCase();
    const ext = extFromPath || MIME_TO_EXT[contentType] || (post.isVideo ? '.mp4' : '.jpg');

    if (contentType) res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}${ext}"`);
    res.setHeader('Cache-Control', 'private, no-store');

    Readable.fromWeb(upstream.body).pipe(res);
  } catch (error) {
    next(error);
  }
});

router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).render('error', { title: 'Post not found', message: 'We couldn’t find that post.' });
    }
    const [post, viewer] = await Promise.all([
      Post.findById(req.params.id)
        .populate('author', 'name username avatar')
        .populate('likes', 'name username avatar')
        .populate('comments.author', 'name username avatar'),
      User.findById(req.session.user.id).select('following'),
    ]);
    if (!post) {
      return res.status(404).render('error', { title: 'Post not found', message: 'We couldn’t find that post.' });
    }
    const followingIds = new Set((viewer?.following || []).map((id) => id.toString()));
    res.render('posts/show', { title: `Post by @${post.author.username}`, post, followingIds });
  } catch (error) {
    next(error);
  }
});

export default router;
