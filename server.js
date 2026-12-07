import 'dotenv/config';
import http from 'node:http';
import connectDatabase, { redactMongoUriCredentials } from './config/db.js';
import { redactEmailSecrets } from './config/email.js';
import { attachSocketServer } from './config/socket.js';
import { getAllowedFrontendOrigins } from './middleware/security.js';
import cors from "cors";

app.use(cors({
  origin: process.env.FRONTEND_URL,
  credentials: true
}));

const port = Number(process.env.PORT || 5000);
const host = process.env.HOST || '0.0.0.0';

process.on('unhandledRejection', (reason) => {
  console.error(
    'Unhandled rejection:',
    redactMongoUriCredentials(redactEmailSecrets(reason?.stack || reason?.message || reason)),
  );
});

try {
  if (
    process.env.NODE_ENV === 'production' &&
    (!process.env.SESSION_SECRET?.trim() ||
      process.env.SESSION_SECRET.trim() === 'replace-this-with-a-long-random-secret')
  ) {
    throw new Error('SESSION_SECRET must be set to a strong random value in production.');
  }

  if (getAllowedFrontendOrigins().size === 0) {
    console.warn('Warning: FRONTEND_ORIGIN is not set. Cross-origin API and Socket.IO requests will be rejected by CORS.');
  }

  await connectDatabase();
  const { default: app } = await import('./app.js');
  const httpServer = http.createServer(app);
  const io = attachSocketServer(httpServer, app.get('sessionMiddleware'));
  app.set('io', io);
  httpServer.listen(port, host, () => {
    console.log(`Frame is running at http://${host}:${port}`);
  });
} catch (error) {
  console.error(
    'Could not start the app:',
    redactMongoUriCredentials(redactEmailSecrets(error?.message || error)),
  );
  process.exit(1);
}
