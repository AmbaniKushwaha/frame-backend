import { OAuth2Client } from 'google-auth-library';

let cachedClient = null;
let cachedClientId = '';

export const getGoogleClientId = () => process.env.GOOGLE_CLIENT_ID?.trim() || '';

export const verifyGoogleIdToken = async (idToken) => {
  const clientId = getGoogleClientId();
  if (!clientId) {
    throw new Error('Google sign-in is not configured on the server.');
  }
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('Missing Google sign-in token.');
  }

  if (!cachedClient || cachedClientId !== clientId) {
    cachedClient = new OAuth2Client(clientId);
    cachedClientId = clientId;
  }

  const ticket = await cachedClient.verifyIdToken({
    idToken,
    audience: clientId,
  });
  const payload = ticket.getPayload();

  if (!payload?.sub || !payload?.email) {
    throw new Error('Google account details were incomplete.');
  }
  if (!payload.email_verified) {
    throw new Error('Your Google email address must be verified to continue.');
  }

  return {
    googleId: String(payload.sub),
    email: String(payload.email).trim().toLowerCase(),
    emailVerified: Boolean(payload.email_verified),
    name: String(payload.name || payload.email.split('@')[0] || 'Frame User').trim().slice(0, 60),
    picture: typeof payload.picture === 'string' ? payload.picture.trim() : '',
  };
};
