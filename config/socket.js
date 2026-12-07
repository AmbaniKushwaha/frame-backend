import { Server } from 'socket.io';
import mongoose from 'mongoose';
import Conversation from '../models/Conversation.js';
import User from '../models/User.js';
import { isOriginAllowed } from '../middleware/security.js';

export const attachSocketServer = (httpServer, sessionMiddleware) => {
  const io = new Server(httpServer, {
    cors: (req, callback) => {
      const origin = req?.headers?.origin;
      if (!origin || !isOriginAllowed(origin, req)) {
        return callback(null, { origin: false });
      }
      return callback(null, {
        origin,
        credentials: true,
        methods: ['GET', 'POST'],
        allowedHeaders: ['Content-Type', 'X-Requested-With', 'X-CSRF-Token'],
      });
    },
    allowRequest: (req, callback) => {
      const origin = req?.headers?.origin;
      if (!origin || isOriginAllowed(origin, req)) {
        return callback(null, true);
      }
      return callback('Origin not allowed', false);
    },
  });

  if (sessionMiddleware) {
    io.engine.use(sessionMiddleware);
  }

  io.use(async (socket, next) => {
    try {
      const sessionUser = socket.request?.session?.user;
      if (!sessionUser?.id) {
        return next(new Error('Unauthorized'));
      }
      if (mongoose.connection.readyState === 1) {
        const dbUser = await User.findById(sessionUser.id).select('sessionVersion');
        if (!dbUser || (dbUser.sessionVersion || 0) !== (sessionUser.sessionVersion || 0)) {
          return next(new Error('Unauthorized'));
        }
      }
      socket.userId = String(sessionUser.id);
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    socket.join(`user:${socket.userId}`);

    socket.on('conversation:join', async (conversationId) => {
      try {
        if (!conversationId || typeof conversationId !== 'string') return;
        const allowed = await Conversation.exists({
          _id: conversationId,
          participants: socket.userId,
        });
        if (allowed) {
          socket.join(`conversation:${conversationId}`);
        }
      } catch {
        // Ignore invalid conversation IDs on socket join
      }
    });

    socket.on('conversation:leave', (conversationId) => {
      if (!conversationId || typeof conversationId !== 'string') return;
      socket.leave(`conversation:${conversationId}`);
    });
  });

  return io;
};
