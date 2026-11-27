import 'dotenv/config';
import connectDatabase, { redactMongoUriCredentials } from './config/db.js';

const port = process.env.PORT || 3000;

try {
  await connectDatabase();
  const { default: app } = await import('./app.js');
  app.listen(port, () => console.log(`Frame is running at http://localhost:${port}`));
} catch (error) {
  console.error('Could not start the app:', redactMongoUriCredentials(error?.message || error));
  process.exit(1);
}
