import mongoose from 'mongoose';
import Conversation, { buildPairKey } from '../models/Conversation.js';
import Message from '../models/Message.js';
import Notification from '../models/Notification.js';
import User from '../models/User.js';

export const MAX_MESSAGE_LENGTH = 1000;
const PAGE_SIZE = 30;

const wantsJson = (req) =>
  req.headers['x-requested-with'] === 'fetch' ||
  req.accepts(['html', 'json']) === 'json';

const serializeUser = (user) => ({
  id: user.id || user._id?.toString() || '',
  name: user.name,
  username: user.username,
  avatar: user.avatar || '',
});

const serializeMessage = (msg, viewerId) => {
  const senderId = msg.sender?._id?.toString() || msg.sender?.id || msg.sender?.toString() || '';
  const recipientId = msg.recipient?._id?.toString() || msg.recipient?.id || msg.recipient?.toString() || '';
  const readIds = (msg.readBy || []).map((id) => id.toString());
  const otherId = senderId === viewerId ? recipientId : senderId;
  return {
    id: msg.id || msg._id.toString(),
    conversationId: msg.conversation?.toString() || '',
    senderId,
    recipientId,
    isOwn: senderId === viewerId,
    text: msg.text,
    readByOther: Boolean(otherId && readIds.includes(otherId)),
    createdAt: (msg.createdAt || new Date()).toISOString(),
  };
};

const getInboxSummaries = async (userId) => {
  const conversations = await Conversation.find({ participants: userId })
    .sort({ lastMessageAt: -1, updatedAt: -1 })
    .populate('participants', 'name username avatar');

  const unreadDocs = await Message.find({
    recipient: userId,
    readBy: { $ne: userId },
  }).select('conversation');

  const unreadByConv = new Map();
  for (const doc of unreadDocs) {
    const key = doc.conversation.toString();
    unreadByConv.set(key, (unreadByConv.get(key) || 0) + 1);
  }

  return conversations
    .map((conv) => {
      const others = (conv.participants || []).filter(
        (p) => p && (p.id || p._id?.toString()) !== userId,
      );
      const otherUser = others[0];
      if (!otherUser) return null;
      const convId = conv.id || conv._id.toString();
      const lastMsg = conv.lastMessage || {};
      const lastSenderId = lastMsg.sender?.toString() || '';
      return {
        id: convId,
        otherUser: serializeUser(otherUser),
        lastMessageText: lastMsg.text || '',
        lastMessageFromMe: lastSenderId === userId,
        lastMessageAt: lastMsg.createdAt || conv.lastMessageAt || conv.updatedAt,
        unreadCount: unreadByConv.get(convId) || 0,
      };
    })
    .filter(Boolean);
};

const loadPagedMessages = async (conversationId, viewerId, beforeCursor = null) => {
  const filter = { conversation: conversationId };
  if (beforeCursor) {
    const parsedDate = new Date(beforeCursor);
    if (!Number.isNaN(parsedDate.getTime())) {
      filter.createdAt = { $lt: parsedDate };
    }
  }

  const raw = await Message.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(PAGE_SIZE + 1);

  const hasMore = raw.length > PAGE_SIZE;
  const pageSlice = hasMore ? raw.slice(0, PAGE_SIZE) : raw;
  pageSlice.reverse();

  const messages = pageSlice.map((msg) => serializeMessage(msg, viewerId));
  const nextBefore = hasMore && messages.length ? messages[0].createdAt : null;

  return { messages, hasMore, nextBefore };
};

const markConversationAsRead = async (conversationId, userId) => {
  await Promise.all([
    Message.updateMany(
      { conversation: conversationId, recipient: userId, readBy: { $ne: userId } },
      { $addToSet: { readBy: userId } },
    ),
    Notification.updateMany(
      { recipient: userId, type: 'message', conversation: conversationId, read: false },
      { read: true },
    ),
  ]);

  const [unreadMessageCount, unreadNotificationCount] = await Promise.all([
    Message.countDocuments({ recipient: userId, readBy: { $ne: userId } }),
    Notification.countDocuments({ recipient: userId, read: false }),
  ]);

  return { unreadMessageCount, unreadNotificationCount };
};

export const showInbox = async (req, res, next) => {
  try {
    const userId = req.session.user.id;
    const conversations = await getInboxSummaries(userId);
    res.render('messages/index', {
      title: 'Messages',
      conversations,
      activeConversation: null,
      messages: [],
      hasMore: false,
      nextBefore: null,
    });
  } catch (error) {
    next(error);
  }
};

export const startConversation = async (req, res, next) => {
  try {
    const actorId = req.session.user.id;
    const target = await User.findOne({
      username: req.params.username.toLowerCase(),
    }).select('name username avatar');

    if (!target) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'User not found.' })
        : res.status(404).render('error', { title: 'User not found', message: 'We couldn’t find that account.' });
    }

    const targetId = target.id || target._id.toString();
    if (targetId === actorId) {
      if (wantsJson(req)) {
        return res.status(400).json({ error: 'You cannot start a conversation with yourself.' });
      }
      req.flash('error', 'You cannot message yourself.');
      return res.redirect(`/users/${target.username}`);
    }

    const pairKey = buildPairKey(actorId, targetId);
    const participants = [actorId, targetId].sort();
    const conversation = await Conversation.findOneAndUpdate(
      { pairKey },
      { $setOnInsert: { pairKey, participants } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    const convId = conversation.id || conversation._id.toString();
    if (wantsJson(req)) {
      return res.json({ conversationId: convId, url: `/messages/${convId}` });
    }
    res.redirect(`/messages/${convId}`);
  } catch (error) {
    next(error);
  }
};

export const showConversation = async (req, res, next) => {
  try {
    const userId = req.session.user.id;
    const convId = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(convId)) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Conversation not found.' })
        : res.status(404).render('error', { title: 'Conversation not found', message: 'We couldn’t find that conversation.' });
    }

    const conversation = await Conversation.findById(convId)
      .populate('participants', 'name username avatar');

    if (!conversation) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Conversation not found.' })
        : res.status(404).render('error', { title: 'Conversation not found', message: 'We couldn’t find that conversation.' });
    }

    const participantIds = (conversation.participants || []).map((p) => p.id || p._id?.toString());
    if (!participantIds.includes(userId)) {
      return wantsJson(req)
        ? res.status(403).json({ error: 'You do not have access to this conversation.' })
        : res.status(403).render('error', { title: 'Access denied', message: 'You cannot view someone else’s conversation.' });
    }

    const otherParticipant = (conversation.participants || []).find(
      (p) => (p.id || p._id?.toString()) !== userId,
    );
    if (!otherParticipant) {
      return res.status(404).render('error', { title: 'User unavailable', message: 'The other participant is no longer available.' });
    }

    if (wantsJson(req)) {
      const { messages, hasMore, nextBefore } = await loadPagedMessages(convId, userId, req.query.before);
      return res.json({ messages, hasMore, nextBefore });
    }

    const counts = await markConversationAsRead(convId, userId);
    res.locals.unreadMessageCount = counts.unreadMessageCount;
    res.locals.unreadNotificationCount = counts.unreadNotificationCount;

    const [conversations, { messages, hasMore, nextBefore }] = await Promise.all([
      getInboxSummaries(userId),
      loadPagedMessages(convId, userId, null),
    ]);

    const io = req.app.get('io');
    if (io) {
      io.to(`conversation:${convId}`).emit('conversation:read', {
        conversationId: convId,
        readerId: userId,
      });
    }

    res.render('messages/index', {
      title: 'Messages',
      conversations,
      activeConversation: {
        id: convId,
        otherUser: serializeUser(otherParticipant),
      },
      messages,
      hasMore,
      nextBefore,
    });
  } catch (error) {
    next(error);
  }
};

export const sendMessage = async (req, res, next) => {
  try {
    const senderId = req.session.user.id;
    const convId = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(convId)) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Conversation not found.' })
        : res.status(404).render('error', { title: 'Conversation not found', message: 'We couldn’t find that conversation.' });
    }

    const conversation = await Conversation.findById(convId)
      .populate('participants', 'name username avatar');
    if (!conversation) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Conversation not found.' })
        : res.status(404).render('error', { title: 'Conversation not found', message: 'We couldn’t find that conversation.' });
    }

    const participants = conversation.participants || [];
    const participantIds = participants.map((p) => p.id || p._id?.toString());
    if (!participantIds.includes(senderId)) {
      return wantsJson(req)
        ? res.status(403).json({ error: 'You cannot send messages in this conversation.' })
        : res.status(403).render('error', { title: 'Access denied', message: 'You cannot send messages in this conversation.' });
    }

    const recipient = participants.find((p) => (p.id || p._id?.toString()) !== senderId);
    const recipientId = recipient?.id || recipient?._id?.toString() || '';
    if (!recipientId) {
      return wantsJson(req)
        ? res.status(404).json({ error: 'Recipient not found.' })
        : res.status(404).render('error', { title: 'Recipient not found', message: 'Recipient is no longer available.' });
    }

    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!rawText) {
      if (wantsJson(req)) return res.status(400).json({ error: 'Please write a message first.' });
      req.flash('error', 'Please write a message first.');
      return res.redirect(`/messages/${convId}`);
    }
    if (rawText.length > MAX_MESSAGE_LENGTH) {
      if (wantsJson(req)) return res.status(400).json({ error: `Messages can be up to ${MAX_MESSAGE_LENGTH} characters.` });
      req.flash('error', `Messages can be up to ${MAX_MESSAGE_LENGTH} characters.`);
      return res.redirect(`/messages/${convId}`);
    }

    const created = await Message.create({
      conversation: conversation._id,
      sender: senderId,
      recipient: recipientId,
      text: rawText,
      readBy: [senderId],
    });

    const preview = rawText.slice(0, 140);
    await Conversation.updateOne(
      { _id: conversation._id },
      {
        lastMessage: {
          text: preview,
          sender: senderId,
          createdAt: created.createdAt,
        },
        lastMessageAt: created.createdAt,
      },
    );

    await Notification.findOneAndUpdate(
      { recipient: recipientId, actor: senderId, type: 'message', conversation: conversation._id },
      {
        post: null,
        commentId: created._id,
        commentText: preview,
        read: false,
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    const [recipientUnreadMsgs, recipientUnreadNotifs] = await Promise.all([
      Message.countDocuments({ recipient: recipientId, readBy: { $ne: recipientId } }),
      Notification.countDocuments({ recipient: recipientId, read: false }),
    ]);

    const io = req.app.get('io');
    if (io) {
      const payload = serializeMessage(created, senderId);
      io.to(`conversation:${convId}`).emit('message:new', {
        ...payload,
        sender: {
          id: senderId,
          name: req.session.user.name,
          username: req.session.user.username,
          avatar: req.session.user.avatar || '',
        },
      });
      io.to(`user:${recipientId}`).emit('inbox:update', {
        conversationId: convId,
        unreadMessageCount: recipientUnreadMsgs,
        unreadNotificationCount: recipientUnreadNotifs,
        preview,
        senderId,
        otherUser: {
          id: senderId,
          name: req.session.user.name,
          username: req.session.user.username,
          avatar: req.session.user.avatar || '',
        },
        createdAt: created.createdAt.toISOString(),
      });
      io.to(`user:${senderId}`).emit('inbox:update', {
        conversationId: convId,
        preview,
        senderId,
        createdAt: created.createdAt.toISOString(),
      });
    }

    if (wantsJson(req)) {
      return res.status(201).json({
        message: serializeMessage(created, senderId),
      });
    }

    res.redirect(`/messages/${convId}`);
  } catch (error) {
    next(error);
  }
};

export const markConversationRead = async (req, res, next) => {
  try {
    const userId = req.session.user.id;
    const convId = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(convId)) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }

    const isMember = await Conversation.exists({ _id: convId, participants: userId });
    if (!isMember) {
      return res.status(403).json({ error: 'Access denied.' });
    }

    const counts = await markConversationAsRead(convId, userId);
    const io = req.app.get('io');
    if (io) {
      io.to(`conversation:${convId}`).emit('conversation:read', {
        conversationId: convId,
        readerId: userId,
      });
    }

    res.json(counts);
  } catch (error) {
    next(error);
  }
};
