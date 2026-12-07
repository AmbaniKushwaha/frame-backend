import crypto from "node:crypto";
import { Router } from "express";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import User from "../models/User.js";
import { verifyGoogleIdToken } from "../config/googleAuth.js";
import {
  getPrimaryFrontendOrigin,
  resolveSessionCookiePolicy,
  rotateCsrfToken,
} from "../middleware/security.js";
import {
  getEmailStatus,
  redactEmailSecrets,
  sendPasswordResetEmail,
  verifySmtpConfiguration,
} from "../config/email.js";

const router = Router();
const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
const RESET_RATE_WINDOW_MS = 15 * 60 * 1000;
const RESET_MAX_PER_IP = 5;
const RESET_MAX_PER_EMAIL = 3;

export const createResetRateLimiter = ({
  windowMs = RESET_RATE_WINDOW_MS,
  maxPerIp = RESET_MAX_PER_IP,
  maxPerEmail = RESET_MAX_PER_EMAIL,
} = {}) => {
  const ipHits = new Map();
  const emailHits = new Map();

  const pruneAndCheck = (store, key, limit, now) => {
    const existing = (store.get(key) || []).filter((ts) => now - ts < windowMs);
    if (existing.length >= limit) {
      store.set(key, existing);
      return false;
    }
    existing.push(now);
    store.set(key, existing);
    if (store.size > 1000) {
      for (const [k, list] of store.entries()) {
        if (!list.some((ts) => now - ts < windowMs)) store.delete(k);
      }
    }
    return true;
  };

  return (ip, email, now = Date.now()) => {
    const ipOk = ip ? pruneAndCheck(ipHits, ip, maxPerIp, now) : true;
    const emailOk = email ? pruneAndCheck(emailHits, email, maxPerEmail, now) : true;
    return ipOk && emailOk;
  };
};

const allowResetRequest = createResetRateLimiter();
const allowAuthAttempt = createResetRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxPerIp: 25,
  maxPerEmail: 25,
});
const asString = (value) => (typeof value === "string" ? value : "");

const hashResetToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

const findValidResetUser = (token) => {
  if (!token || typeof token !== "string") return Promise.resolve(null);
  return User.findOne({
    resetPasswordTokenHash: hashResetToken(token),
    resetPasswordExpiresAt: { $gt: new Date() },
  });
};

const buildResetBaseUrl = (req) => {
  const configured = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  const frontendOrigin = getPrimaryFrontendOrigin();
  if (frontendOrigin) return frontendOrigin;
  return `${req.protocol}://${req.get("host")}`;
};

const invalidateUserStoredSessions = async (userId) => {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) return;
  try {
    const escaped = String(userId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await mongoose.connection.db
      .collection("sessions")
      .deleteMany({ session: { $regex: `"id":"${escaped}"` } });
  } catch {
    // Session invalidation is still enforced via User.sessionVersion checks
  }
};

const generateUniqueUsername = async (googleProfile) => {
  const emailLocal = (googleProfile.email || "").split("@")[0] || "";
  const baseRaw = (emailLocal || googleProfile.name || "frameuser")
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, "");
  let base = baseRaw.replace(/^\.+|\.+$/g, "").slice(0, 18);
  if (base.length < 3) {
    base = `${base}user`.slice(0, 18);
  }

  if (!(await User.exists({ username: base }))) {
    return base;
  }

  for (let i = 1; i <= 50; i += 1) {
    const suffix = String(i);
    const candidate = `${base.slice(0, 24 - suffix.length)}${suffix}`;
    if (!(await User.exists({ username: candidate }))) {
      return candidate;
    }
  }

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const suffix = `_${crypto.randomBytes(2).toString("hex")}`;
    const candidate = `${base.slice(0, 24 - suffix.length)}${suffix}`;
    if (!(await User.exists({ username: candidate }))) {
      return candidate;
    }
  }

  return `user_${crypto.randomBytes(4).toString("hex")}`;
};

const buildSessionUser = (user) => ({
  id: user.id,
  name: user.name,
  username: user.username,
  avatar: user.avatar,
  theme: user.theme || "dark",
  sessionVersion: user.sessionVersion || 0,
});

router.post("/register", async (req, res, next) => {
  try {
    if (!allowAuthAttempt(req.ip || "", "")) {
      return res.status(429).json({
        error: "Too many authentication attempts. Please wait a few minutes and try again.",
      });
    }
    const name = asString(req.body?.name);
    const username = asString(req.body?.username);
    const email = asString(req.body?.email);
    const password = asString(req.body?.password);

    if (!name.trim() || !username.trim() || !email.trim() || !password) {
      return res.status(400).json({ error: "Please complete every field." });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: "Your password needs at least 8 characters." });
    }
    const normalizedUsername = username.trim().toLowerCase();
    if (!/^[a-z0-9_.]{3,24}$/.test(normalizedUsername)) {
      return res.status(400).json({
        error: "Usernames can use 3–24 letters, numbers, dots, or underscores.",
      });
    }
    const existing = await User.findOne({
      $or: [
        { email: email.trim().toLowerCase() },
        { username: normalizedUsername },
      ],
    });
    if (existing) {
      return res.status(409).json({ error: "That email or username is already in use." });
    }

    const user = await User.create({
      name: name.trim(),
      username: normalizedUsername,
      email: email.trim().toLowerCase(),
      passwordHash: await bcrypt.hash(password, 12),
    });
    const sessionUser = buildSessionUser(user);
    req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.user = sessionUser;
      const csrfToken = rotateCsrfToken(req);
      return res.status(201).json({
        user: sessionUser,
        csrfToken,
        message: "Welcome to Frame. Your space is ready.",
      });
    });
  } catch (error) {
    next(error);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    if (!allowAuthAttempt(req.ip || "", "")) {
      return res.status(429).json({
        error: "Too many sign-in attempts. Please wait a few minutes and try again.",
      });
    }
    const email = asString(req.body?.email).trim().toLowerCase();
    const password = asString(req.body?.password);
    const user = email ? await User.findOne({ email }) : null;
    if (
      !user ||
      !user.passwordHash ||
      !(await bcrypt.compare(password, user.passwordHash))
    ) {
      return res.status(401).json({ error: "Email or password wasn’t recognised." });
    }
    const sessionUser = buildSessionUser(user);
    req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.user = sessionUser;
      const csrfToken = rotateCsrfToken(req);
      const welcome = `Good to see you, ${user.name.split(" ")[0]}.`;
      return res.json({ user: sessionUser, csrfToken, message: welcome });
    });
  } catch (error) {
    next(error);
  }
});

export const handleGoogleAuth = async (req, res, next) => {
  try {
    const idToken = req.body?.credential || req.body?.idToken || "";
    const googleProfile = await verifyGoogleIdToken(idToken);

    let user = await User.findOne({ googleId: googleProfile.googleId });
    let isNewAccount = false;

    if (!user) {
      const existingByEmail = await User.findOne({ email: googleProfile.email });
      if (existingByEmail) {
        if (existingByEmail.googleId && existingByEmail.googleId !== googleProfile.googleId) {
          return res.status(409).json({
            error: "This email is already associated with another Google account.",
          });
        }
        if (!existingByEmail.googleId) {
          return res.status(409).json({
            error: "An account with this email already exists using a password. Please sign in with your email and password.",
          });
        }
        user = existingByEmail;
      } else {
        const username = await generateUniqueUsername(googleProfile);
        user = await User.create({
          name: googleProfile.name,
          username,
          email: googleProfile.email,
          passwordHash: "",
          googleId: googleProfile.googleId,
          authProvider: "google",
          avatar: googleProfile.picture || "",
        });
        isNewAccount = true;
      }
    }

    req.session.regenerate((error) => {
      if (error) return next(error);
      const sessionUser = buildSessionUser(user);
      req.session.user = sessionUser;
      const csrfToken = rotateCsrfToken(req);
      const noticeText = isNewAccount
        ? "Welcome to Frame. Your space is ready."
        : `Good to see you, ${user.name.split(" ")[0]}.`;
      return res.json({ user: sessionUser, csrfToken, message: noticeText, redirectUrl: "/" });
    });
  } catch (error) {
    const message = error?.message || "Could not sign in with Google.";
    return res.status(401).json({ error: message });
  }
};

router.post("/auth/google", handleGoogleAuth);

router.post("/forgot-password", async (req, res, next) => {
  try {
    const email = asString(req.body?.email).trim().toLowerCase();
    if (!email) {
      return res.status(400).json({ error: "Please enter your email address." });
    }

    if (!allowResetRequest(req.ip || "", email)) {
      return res.status(429).json({
        error: "Too many password reset requests. Please wait a few minutes and try again.",
      });
    }

    const emailStatus = getEmailStatus();
    if (!emailStatus.configured) {
      console.warn(
        `Password reset email unavailable: SMTP settings missing or unconfigured (${emailStatus.missing.join(", ")}).`,
      );
      return res.status(503).json({
        error: "Password reset emails are unavailable right now because email delivery is not configured.",
      });
    }

    try {
      await verifySmtpConfiguration();
    } catch (verifyError) {
      console.error(
        "SMTP verification failed for password reset:",
        redactEmailSecrets(verifyError?.message || "Verification failed"),
      );
      return res.status(503).json({
        error: "We could not send a password reset email right now. Please try again later.",
      });
    }

    const user = await User.findOne({ email });
    if (user) {
      const rawToken = crypto.randomBytes(32).toString("hex");
      user.resetPasswordTokenHash = hashResetToken(rawToken);
      user.resetPasswordExpiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
      await user.save();

      const resetUrl = `${buildResetBaseUrl(req)}/reset-password/${rawToken}`;

      try {
        await sendPasswordResetEmail({
          to: user.email,
          name: user.name,
          resetUrl,
        });
      } catch (mailError) {
        user.resetPasswordTokenHash = "";
        user.resetPasswordExpiresAt = null;
        await user.save();
        console.error(
          "Password reset email delivery failed:",
          redactEmailSecrets(mailError?.message || "Delivery error"),
        );
        return res.status(503).json({
          error: "We could not send a password reset email right now. Please try again later.",
        });
      }
    }

    return res.json({
      message: "If an account exists for that email address, we’ve sent a password reset link.",
    });
  } catch (error) {
    next(error);
  }
});

router.get("/reset-password/:token", async (req, res, next) => {
  try {
    const user = await findValidResetUser(req.params.token);
    if (!user) {
      return res.status(400).json({
        valid: false,
        error: "That reset link is invalid or has expired. Please request a new one.",
      });
    }
    return res.json({ valid: true });
  } catch (error) {
    next(error);
  }
});

router.post("/reset-password/:token", async (req, res, next) => {
  try {
    const user = await findValidResetUser(req.params.token);
    if (!user) {
      return res.status(400).json({
        error: "That reset link is invalid or has expired. Please request a new one.",
      });
    }

    const password = asString(req.body?.password);
    const confirmPassword = asString(req.body?.confirmPassword);
    if (password.length < 8) {
      return res.status(400).json({ error: "Your password needs at least 8 characters." });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({ error: "Passwords do not match." });
    }

    user.passwordHash = await bcrypt.hash(password, 12);
    user.resetPasswordTokenHash = "";
    user.resetPasswordExpiresAt = null;
    user.sessionVersion = (user.sessionVersion || 0) + 1;
    await user.save();

    await invalidateUserStoredSessions(user._id || user.id);

    req.session.regenerate((error) => {
      if (error) return next(error);
      return res.json({
        message: "Your password has been reset. Please sign in with your new password.",
      });
    });
  } catch (error) {
    next(error);
  }
});

router.post("/logout", (req, res, next) =>
  req.session.destroy((error) => {
    if (error) return next(error);
    const cookiePolicy = resolveSessionCookiePolicy(req);
    res.clearCookie("frame.sid", {
      httpOnly: true,
      sameSite: cookiePolicy.sameSite,
      secure: cookiePolicy.secure,
      path: "/",
    });
    return res.json({ ok: true });
  }),
);

export default router;
