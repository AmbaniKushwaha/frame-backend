import Post from '../models/Post.js';
import User from '../models/User.js';
import { serializePost } from './postRoutes.js';

export const getFeedData = async (viewerId, formatDate) => {
  const [posts, people, viewer] = await Promise.all([
    Post.find()
      .sort({ createdAt: -1 })
      .limit(50)
      .populate('author', 'name username avatar')
      .populate('likes', 'name username avatar')
      .populate('comments.author', 'name username avatar'),
    User.find({ _id: { $ne: viewerId } }).sort({ createdAt: -1 }).limit(5).select('name username avatar'),
    User.findById(viewerId).select('following'),
  ]);
  const followingIds = new Set((viewer?.following || []).map((id) => id.toString()));
  return {
    posts,
    followingIds,
    serializedPosts: posts.map((post) => serializePost(post, viewerId, followingIds, formatDate)),
    people: people.map((p) => ({
      id: p.id || p._id?.toString() || '',
      name: p.name,
      username: p.username,
      avatar: p.avatar || '',
    })),
  };
};

export const getReelsData = async (viewerId, formatDate) => {
  const [reels, viewer] = await Promise.all([
    Post.find({ mediaType: 'video', video: { $ne: '' } })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate('author', 'name username avatar')
      .populate('likes', 'name username avatar')
      .populate('comments.author', 'name username avatar'),
    User.findById(viewerId).select('following'),
  ]);
  const followingIds = new Set((viewer?.following || []).map((id) => id.toString()));
  return {
    reels,
    followingIds,
    serializedReels: reels.map((reel) => serializePost(reel, viewerId, followingIds, formatDate)),
  };
};
