import crypto from 'node:crypto';
import cors from 'cors';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Multi-tenant hosting suffixes where distinct subdomains are different sites (PSL).
const PUBLIC_HOSTING_SUFFIXES = [
  '.onrender.com',
  '.vercel.app',
  '.netlify.app',
  '.pages.dev',
  '.herokuapp.com',
  '.fly.dev',
  '.railway.app',
  '.up.railway.app',
  '.github.io',
  '.web.app',
  '.firebaseapp.com',
  '.workers.dev',
  '.glitch.me',
];

const normalizeOrigin = (value = '') => {
  const trimmed = String(value).trim();
  if (!trimmed || trimmed === '*') return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.origin;
  } catch {
    return '';
  }
};

export const getAllowedFrontendOrigins = () => {
  const raw = [
    process.env.FRONTEND_ORIGIN,
    process.env.FRONTEND_URL,
    process.env.CORS_ORIGIN,
  ]
    .filter(Boolean)
    .join(',');
  const origins = new Set();
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed === '*') {
      console.warn('Ignoring wildcard "*" in FRONTEND_ORIGIN; credentialed CORS requires explicit origins.');
      continue;
    }
    const normalized = normalizeOrigin(trimmed);
    if (normalized) {
      origins.add(normalized);
    } else {
      console.warn(`Ignoring invalid FRONTEND_ORIGIN entry: "${trimmed}"`);
    }
  }
  return origins;
};

export const getPrimaryFrontendOrigin = () => {
  const allowed = getAllowedFrontendOrigins();
  return allowed.values().next().value || '';
};

const getRequestSelfOrigin = (req) => {
  const host = req?.headers?.host || req?.get?.('host');
  if (!host) return '';
  const forwardedProto = req.headers?.['x-forwarded-proto'];
  const proto =
    (typeof forwardedProto === 'string' && forwardedProto.split(',')[0].trim()) ||
    req.protocol ||
    (req.socket?.encrypted ? 'https' : 'http');
  return normalizeOrigin(`${proto}://${host}`);
};

export const isOriginAllowed = (origin, req) => {
  if (!origin) return true;
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  if (getAllowedFrontendOrigins().has(normalized)) return true;
  const selfOrigin = getRequestSelfOrigin(req);
  return Boolean(selfOrigin && normalized === selfOrigin);
};

export const corsMiddleware = cors((req, callback) => {
  const origin = req.headers?.origin;
  if (!origin) {
    return callback(null, { origin: false });
  }

  const normalized = normalizeOrigin(origin);
  const allowed = Boolean(normalized && isOriginAllowed(normalized, req));
  if (!allowed) {
    return callback(null, { origin: false });
  }

  return callback(null, {
    origin: normalized,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-CSRF-Token'],
    exposedHeaders: ['Content-Disposition'],
    optionsSuccessStatus: 204,
  });
});

export const rejectDisallowedCorsOrigin = (req, res, next) => {
  const origin = req.headers?.origin;
  if (!origin || isOriginAllowed(origin, req)) {
    return next();
  }
  if (req.method === 'OPTIONS' || req.originalUrl?.startsWith('/api/') || req.headers['x-requested-with'] === 'fetch') {
    return res.status(403).json({ error: 'Origin not allowed.' });
  }
  return res.status(403).send('Origin not allowed.');
};

const isIpOrLocalhost = (hostname = '') =>
  hostname === 'localhost' ||
  hostname === '127.0.0.1' ||
  hostname === '::1' ||
  /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);

const getSiteKey = (hostname = '') => {
  const lower = hostname.toLowerCase();
  if (lower === '127.0.0.1' || lower === '::1' || lower === 'localhost') {
    return 'localhost';
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(lower)) {
    return lower;
  }
  for (const suffix of PUBLIC_HOSTING_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      return lower;
    }
  }
  const parts = lower.split('.').filter(Boolean);
  if (parts.length <= 2) return lower;
  return parts.slice(-2).join('.');
};

export const areOriginsCrossSite = (originA, originB) => {
  const normA = normalizeOrigin(originA);
  const normB = normalizeOrigin(originB);
  if (!normA || !normB) return false;
  if (normA === normB) return false;

  const urlA = new URL(normA);
  const urlB = new URL(normB);
  if (urlA.protocol !== urlB.protocol) return true;

  if (isIpOrLocalhost(urlA.hostname) && isIpOrLocalhost(urlB.hostname)) {
    return getSiteKey(urlA.hostname) !== getSiteKey(urlB.hostname);
  }

  return getSiteKey(urlA.hostname) !== getSiteKey(urlB.hostname);
};

const isRequestHttps = (req) => {
  if (process.env.NODE_ENV === 'production') return true;
  if (req?.secure) return true;
  const forwarded = req?.headers?.['x-forwarded-proto'];
  if (typeof forwarded === 'string' && forwarded.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return false;
};

export const resolveSessionCookiePolicy = (req = null) => {
  const override = process.env.COOKIE_SAMESITE?.trim().toLowerCase();
  const secure = isRequestHttps(req);

  if (override === 'none') {
    return { sameSite: 'none', secure: true };
  }
  if (override === 'lax' || override === 'strict') {
    return { sameSite: override, secure };
  }

  const backendOrigin =
    normalizeOrigin(process.env.BACKEND_ORIGIN || process.env.RENDER_EXTERNAL_URL || '') ||
    (req ? getRequestSelfOrigin(req) : '');

  const reqOrigin = req?.headers?.origin ? normalizeOrigin(req.headers.origin) : '';
  const allowedOrigins = getAllowedFrontendOrigins();
  const targetFrontendOrigin =
    (reqOrigin && allowedOrigins.has(reqOrigin) ? reqOrigin : '') ||
    getPrimaryFrontendOrigin();

  if (secure && targetFrontendOrigin && backendOrigin && areOriginsCrossSite(targetFrontendOrigin, backendOrigin)) {
    return { sameSite: 'none', secure: true };
  }

  return { sameSite: 'lax', secure };
};

export const applySessionCookiePolicy = (req, res, next) => {
  const syncCookie = (sess) => {
    if (!sess?.cookie) return;
    const policy = resolveSessionCookiePolicy(req);
    sess.cookie.httpOnly = true;
    sess.cookie.sameSite = policy.sameSite;
    sess.cookie.secure = policy.secure;
  };

  if (req.session) {
    syncCookie(req.session);
    const originalRegenerate = req.session.regenerate.bind(req.session);
    req.session.regenerate = (cb) =>
      originalRegenerate((err) => {
        if (!err && req.session) {
          syncCookie(req.session);
        }
        cb?.(err);
      });
  }

  next();
};

export const ensureCsrfToken = (req) => {
  if (!req?.session) return '';
  if (!req.session.csrfToken || typeof req.session.csrfToken !== 'string') {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  return req.session.csrfToken;
};

export const rotateCsrfToken = (req) => {
  if (!req?.session) return '';
  req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  return req.session.csrfToken;
};

const tokensMatch = (provided, expected) => {
  if (!provided || !expected || typeof provided !== 'string' || typeof expected !== 'string') {
    return false;
  }
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

const sendCsrfRejection = (_req, res) =>
  res.status(403).json({
    error: 'Invalid or missing CSRF token. Please refresh and try again.',
  });

const MULTIPART_UPLOAD_ROUTES = new Set([
  'POST:/posts',
  'POST:/api/posts',
  'POST:/profile/edit',
  'POST:/api/profile/edit',
]);

const isMultipartUploadRoute = (req) => {
  const pathWithoutQuery = (req.originalUrl || req.path || '').split('?')[0].replace(/\/+$/, '') || '/';
  const key = `${req.method.toUpperCase()}:${pathWithoutQuery}`;
  if (MULTIPART_UPLOAD_ROUTES.has(key)) return true;
  return (
    req.method.toUpperCase() === 'PUT' &&
    (/^\/posts\/[^/]+$/.test(pathWithoutQuery) || /^\/api\/posts\/[^/]+$/.test(pathWithoutQuery))
  );
};

export const csrfProtection = (req, res, next) => {
  if (!WRITE_METHODS.has(req.method.toUpperCase())) {
    return next();
  }

  // Only cookie-authenticated write requests require CSRF verification.
  if (!req.session?.user) {
    return next();
  }

  const expectedToken = req.session.csrfToken;
  const headerToken = req.get('x-csrf-token');

  if (headerToken) {
    if (!tokensMatch(headerToken, expectedToken)) {
      return sendCsrfRejection(req, res);
    }
    return next();
  }

  // HTML multipart forms cannot attach custom headers; defer to post-multer body check on upload routes only.
  if (req.is('multipart/form-data') && isMultipartUploadRoute(req)) {
    return next();
  }

  const bodyToken = typeof req.body?._csrf === 'string' ? req.body._csrf : '';
  if (!tokensMatch(bodyToken, expectedToken)) {
    return sendCsrfRejection(req, res);
  }

  return next();
};

export const requireMultipartCsrf = (req, res, next) => {
  if (!req.session?.user) {
    return next();
  }
  const expectedToken = req.session.csrfToken;
  const provided = req.get('x-csrf-token') || (typeof req.body?._csrf === 'string' ? req.body._csrf : '');
  if (!tokensMatch(provided, expectedToken)) {
    return sendCsrfRejection(req, res);
  }
  return next();
};
