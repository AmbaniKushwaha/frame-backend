import { Server } from 'socket.io';
import Conversation from '../models/Conversation.js';

export const attachSocketServer = (httpServer, sessionMiddleware) => {
  const io = new Server(httpServer);

  if (sessionMiddleware) {
    io.engine.use(sessionMiddleware);
  }

  io.use((socket, next) => {
    const userId = socket.request?.session?.user?.id;
    if (!userId) {
      return next(new Error('Unauthorized'));
    }
    socket.userId = String(userId);
    next();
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
