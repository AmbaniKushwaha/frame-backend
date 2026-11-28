import 'dotenv/config';
import http from 'node:http';
import connectDatabase, { redactMongoUriCredentials } from './config/db.js';
import { attachSocketServer } from './config/socket.js';

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';

try {
  if (
    process.env.NODE_ENV === 'production' &&
    (!process.env.SESSION_SECRET?.trim() ||
      process.env.SESSION_SECRET.trim() === 'replace-this-with-a-long-random-secret')
  ) {
    throw new Error('SESSION_SECRET must be set to a strong random value in production.');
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
  console.error('Could not start the app:', redactMongoUriCredentials(error?.message || error));
  process.exit(1);
}
