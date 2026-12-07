import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import mongoose from 'mongoose';
import Post from '../models/Post.js';
import Notification from '../models/Notification.js';
import User from '../models/User.js';
import requireAuth from '../middleware/requireAuth.js';
import { requireMultipartCsrf } from '../middleware/security.js';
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

const asString = (value) => (typeof value === 'string' ? value : '');

export const serializePost = (post, viewerId = '', followingIds = new Set(), formatDate = (d) => String(d)) => {
  const likes = post.likes || [];
  const likedUsers = likes
    .filter((u) => u && typeof u === 'object' && u.username)
    .map((u) => ({
      id: u.id || u._id?.toString() || '',
      name: u.name,
      username: u.username,
      avatar: u.avatar || '',
    }));
  const authorObj = post.author && typeof post.author === 'object' ? post.author : {};
  const authorId = authorObj.id || authorObj._id?.toString() || post.author?.toString() || '';
  const isOwner = Boolean(viewerId && authorId === viewerId);
  const isFollowingAuthor = Boolean(
    !isOwner &&
    followingIds &&
    (typeof followingIds.has === 'function'
      ? followingIds.has(authorId)
      : Array.isArray(followingIds) && followingIds.includes(authorId)),
  );
  const comments = (post.comments || []).map((comment) => {
    const cAuthor = comment.author && typeof comment.author === 'object'
      ? comment.author
      : { username: 'deleted', name: 'Deleted user' };
    const cAuthorId = comment.author?._id?.toString() || comment.author?.id || '';
    return {
      id: comment._id?.toString() || comment.id || '',
      text: comment.text,
      date: formatDate(comment.createdAt || post.createdAt),
      canDelete: Boolean(viewerId && (cAuthorId === viewerId || authorId === viewerId)),
      author: {
        id: cAuthorId,
        name: cAuthor.name,
        username: cAuthor.username,
        avatar: cAuthor.avatar || '',
      },
    };
  });

  return {
    id: post.id || post._id?.toString() || '',
    mediaType: post.isVideo || post.mediaType === 'video' ? 'video' : 'image',
    isVideo: Boolean(post.isVideo || post.mediaType === 'video'),
    video: post.video || '',
    photos: post.photos || (post.images?.length ? post.images : (post.image ? [post.image] : [])),
    caption: post.caption || '',
    createdAt: post.createdAt,
    date: formatDate(post.createdAt || new Date()),
    isOwner,
    isFollowingAuthor,
    author: {
      id: authorId,
      name: authorObj.name || '',
      username: authorObj.username || '',
      avatar: authorObj.avatar || '',
    },
    likesCount: likes.length,
    liked: Boolean(viewerId && likes.some((u) => (u?._id?.toString() || u?.id || u?.toString()) === viewerId)),
    likedUsers,
    comments,
  };
};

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
      return res.status(404).json({ error: 'Post not found.' });
    }
    const post = await Post.findById(req.params.id);
    if (!post) {
      return res.status(404).json({ error: 'Post not found.' });
    }
    if (post.author.toString() !== req.session.user.id) {
      return res.status(403).json({ error: 'You can only modify your own posts.' });
    }
    req.post = post;
    next();
  } catch (error) {
    next(error);
  }
};

const inFlightSubmissions = new Map();

router.post('/', requireAuth, uploadFields, requireMultipartCsrf, async (req, res, next) => {
  const userId = req.session.user.id;
  const rawToken = typeof req.body?.submissionToken === 'string' ? req.body.submissionToken.trim() : '';
  const submissionToken = /^[a-zA-Z0-9_-]{8,128}$/.test(rawToken) ? rawToken : '';
  const lockKey = submissionToken ? `${userId}:${submissionToken}` : '';

  if (lockKey && inFlightSubmissions.has(lockKey)) {
    try {
      const outcome = await inFlightSubmissions.get(lockKey);
      return res.status(outcome?.post ? 201 : 200).json({
        post: outcome?.post || null,
        message: outcome?.flashText || 'Your post is already published.',
        redirectUrl: outcome?.redirectUrl || '/',
      });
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
        return res.json({ redirectUrl, message: flashText, postId: existingPost._id.toString() });
      }
    }

    const imageFiles = req.files?.images || [];
    const videoFiles = req.files?.video || [];
    const failCreate = (message, target = '/posts/new') => {
      resolveSubmission?.({ redirectUrl: target });
      return res.status(400).json({ error: message });
    };

    if (imageFiles.length && videoFiles.length) {
      return failCreate('Please choose either photos or one short video per post.');
    }
    if (!imageFiles.length && !videoFiles.length) {
      return failCreate('Choose photos or a short video to share.');
    }

    const caption = asString(req.body?.caption).trim();
    if (caption.length > 500) {
      return failCreate('Captions can be up to 500 characters.', videoFiles.length ? '/posts/new?type=video' : '/posts/new');
    }

    if (videoFiles.length) {
      const videoFile = videoFiles[0];
      const { duration, error } = validateVideoUpload(videoFile);
      if (error) {
        return failCreate(error, '/posts/new?type=video');
      }

      uploadedVideoAsset = await uploadImageToImageKit(videoFile, '/frame/videos');
      const created = await Post.create({
        author: userId,
        mediaType: 'video',
        video: uploadedVideoAsset.url,
        videoFileId: uploadedVideoAsset.fileId,
        videoDuration: Math.round(duration * 10) / 10,
        caption,
        ...(submissionToken ? { submissionId: submissionToken } : {}),
      });
      const flashText = 'Your reel is out in the world.';
      const serialized = { id: created.id, mediaType: 'video', redirectUrl: '/reels' };
      resolveSubmission?.({ redirectUrl: '/reels', flashText, post: serialized });
      return res.status(201).json({ post: serialized, redirectUrl: '/reels', message: flashText });
    }

    const imageError = validateImageBatch(imageFiles);
    if (imageError) {
      return failCreate(imageError);
    }

    uploadedAssets = await uploadImagesToImageKit(imageFiles, '/frame/posts');
    const images = uploadedAssets.map((asset) => asset.url);

    const created = await Post.create({
      author: userId,
      mediaType: 'image',
      image: images[0],
      images,
      imageAssets: uploadedAssets,
      caption,
      ...(submissionToken ? { submissionId: submissionToken } : {}),
    });
    const flashText = images.length === 1 ? 'Your photo is out in the world.' : 'Your photos are out in the world.';
    const serialized = { id: created.id, mediaType: 'image', redirectUrl: '/' };
    resolveSubmission?.({ redirectUrl: '/', flashText, post: serialized });
    return res.status(201).json({ post: serialized, redirectUrl: '/', message: flashText });
  } catch (error) {
    await deleteImagesFromImageKit(uploadedAssets.map((asset) => asset.fileId));
    if (uploadedVideoAsset?.fileId) await deleteImageFromImageKit(uploadedVideoAsset.fileId);

    if (error?.code === 11000 && submissionToken) {
      const existingPost = await Post.findOne({ author: userId, submissionId: submissionToken })
        .select('mediaType');
      if (existingPost) {
        const redirectUrl = existingPost.mediaType === 'video' ? '/reels' : '/';
        resolveSubmission?.({ redirectUrl });
        return res.json({ redirectUrl, postId: existingPost._id.toString() });
      }
    }

    rejectSubmission?.(error);
    next(error);
  } finally {
    if (lockKey) inFlightSubmissions.delete(lockKey);
  }
});

router.put('/:id', requireAuth, requirePostOwner, uploadFields, requireMultipartCsrf, async (req, res, next) => {
  let uploadedAssets = [];
  let uploadedVideoAsset = null;
  try {
    const caption = asString(req.body?.caption).trim();
    if (caption.length > 500) {
      return res.status(400).json({ error: 'Captions can be up to 500 characters.' });
    }

    const imageFiles = req.files?.images || [];
    const videoFiles = req.files?.video || [];

    if (req.post.isVideo) {
      if (imageFiles.length) {
        return res.status(400).json({
          error: 'Video posts can only be updated with a replacement MP4 or WebM video.',
        });
      }

      const previousVideoFileId = req.post.videoFileId;
      if (videoFiles.length) {
        const videoFile = videoFiles[0];
        const { duration, error } = validateVideoUpload(videoFile);
        if (error) {
          return res.status(400).json({ error });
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

      return res.json({ redirectUrl: '/reels', message: 'Your post has been updated.' });
    }

    if (videoFiles.length) {
      return res.status(400).json({ error: 'Photo posts can only be updated with photos.' });
    }

    const imageError = validateImageBatch(imageFiles);
    if (imageError) {
      return res.status(400).json({ error: imageError });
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
      return res.status(400).json({ error: 'A post needs at least one photo.' });
    }
    if (totalCount > MAX_POST_PHOTOS) {
      return res.status(400).json({ error: `You can upload up to ${MAX_POST_PHOTOS} photos per post.` });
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
    return res.json({ redirectUrl: '/', message: 'Your post has been updated.' });
  } catch (error) {
    await deleteImagesFromImageKit(uploadedAssets.map((asset) => asset.fileId));
    if (uploadedVideoAsset?.fileId) await deleteImageFromImageKit(uploadedVideoAsset.fileId);
    next(error);
  }
});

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
      return res.status(404).json({ error: 'Post not found.' });
    }

    await Notification.deleteMany({ post: post._id });
    await cleanupUnreferencedImageKitFiles(post._id, uniqueFileIds);

    const message = isVideo ? 'Your reel has been deleted.' : 'Your post has been deleted.';
    return res.json({
      deletedId: postId,
      mediaType: isVideo ? 'video' : 'image',
      message,
    });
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
      return res.status(404).json({ error: 'Post not found.' });
    }
    const post = await Post.findById(req.params.id);
    if (!post) {
      return res.status(404).json({ error: 'Post not found.' });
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

    return res.json({ liked, likesCount, likedUsers });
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
      return res.status(404).json({ error: 'Post not found.' });
    }
    const post = await Post.findById(req.params.id);
    if (!post) {
      return res.status(404).json({ error: 'Post not found.' });
    }

    const text = asString(req.body?.text).trim();
    if (!text) {
      return res.status(400).json({ error: 'Please enter a comment.' });
    }
    if (text.length > 300) {
      return res.status(400).json({ error: 'Comments can be up to 300 characters.' });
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

    return res.status(201).json({ comment, commentsCount: post.comments.length });
  } catch (error) {
    next(error);
  }
});

router.delete('/:id/comments/:commentId', requireAuth, async (req, res, next) => {
  try {
    if (
      !mongoose.Types.ObjectId.isValid(req.params.id) ||
      !mongoose.Types.ObjectId.isValid(req.params.commentId)
    ) {
      return res.status(404).json({ error: 'Comment not found.' });
    }

    const post = await Post.findById(req.params.id);
    if (!post) {
      return res.status(404).json({ error: 'Post not found.' });
    }

    const comment = post.comments.id(req.params.commentId);
    if (!comment) {
      return res.status(404).json({ error: 'Comment not found.' });
    }

    const userId = req.session.user.id;
    const canDelete =
      comment.author.toString() === userId ||
      post.author.toString() === userId;

    if (!canDelete) {
      return res.status(403).json({ error: 'You do not have permission to delete this comment.' });
    }

    post.comments.pull({ _id: comment._id });
    await post.save();
    await Notification.deleteMany({ commentId: comment._id });

    return res.json({ deletedId: req.params.commentId, commentsCount: post.comments.length });
  } catch (error) {
    next(error);
  }
});

router.get('/:id/download', requireAuth, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Post not found.' });
    }
    const post = await Post.findById(req.params.id).populate('author', 'username');
    if (!post) {
      return res.status(404).json({ error: 'Post not found.' });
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
        return res.status(404).json({ error: 'Photo not found.' });
      }
      mediaUrl = photos[index];
      baseName = photos.length > 1 ? `${baseName}-photo-${index + 1}` : baseName;
    }

    if (mediaUrl.startsWith('/uploads/')) {
      const filePath = path.join(legacyUploadDirectory, path.basename(mediaUrl));
      try {
        await fs.access(filePath);
      } catch {
        return res.status(404).json({ error: 'Media file not found.' });
      }
      const ext = path.extname(filePath).toLowerCase() || (post.isVideo ? '.mp4' : '.jpg');
      return res.download(filePath, `${baseName}${ext}`);
    }

    const parsed = new URL(mediaUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return res.status(400).json({ error: 'Unable to download this media file.' });
    }

    const upstream = await fetch(parsed.toString(), {
      signal: AbortSignal.timeout(20000),
    });
    if (!upstream.ok || !upstream.body) {
      return res.status(502).json({ error: 'Could not retrieve that media file right now.' });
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
      return res.status(404).json({ error: 'Post not found.' });
    }
    const [post, viewer] = await Promise.all([
      Post.findById(req.params.id)
        .populate('author', 'name username avatar')
        .populate('likes', 'name username avatar')
        .populate('comments.author', 'name username avatar'),
      User.findById(req.session.user.id).select('following'),
    ]);
    if (!post) {
      return res.status(404).json({ error: 'Post not found.' });
    }
    const followingIds = new Set((viewer?.following || []).map((id) => id.toString()));
    return res.json({
      post: serializePost(post, req.session.user.id, followingIds, req.app.locals.formatDate),
    });
  } catch (error) {
    next(error);
  }
});

export default router;
