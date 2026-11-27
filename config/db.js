import mongoose from 'mongoose';
import dns from 'dns';

try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch {
  // DNS override fallback
}

export const redactMongoUriCredentials = (text = '') =>
  String(text).replace(/(mongodb(?:\+srv)?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1***:***@');

const connectDatabase = async () => {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new Error(
      'MONGODB_URI is missing. Copy .env.example to .env for local runs or set MONGODB_URI in your environment with a MongoDB Atlas connection string.'
    );
  }

  if (!/^mongodb(\+srv)?:\/\//i.test(uri)) {
    throw new Error(
      'MONGODB_URI is invalid. Expected a MongoDB connection string starting with "mongodb+srv://" or "mongodb://".'
    );
  }

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 10000,
    });
    console.log('Connected to MongoDB Atlas');
  } catch (error) {
    const safeReason = redactMongoUriCredentials(error?.message || 'Unknown database connection error');
    throw new Error(
      `Failed to connect to MongoDB Atlas (${safeReason}). Verify MONGODB_URI, your Atlas database user credentials, and the Atlas IP Access List.`
    );
  }
};

export default connectDatabase;
