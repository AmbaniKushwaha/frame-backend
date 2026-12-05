import crypto from "node:crypto";
import { Router } from "express";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import User from "../models/User.js";
import { getGoogleClientId, verifyGoogleIdToken } from "../config/googleAuth.js";
import {
//   getEmailStatus,
//   redactEmailSecrets,
  sendPasswordResetEmail,
//   verifySmtpConfiguration,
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

const wantsJson = (req) =>
  req.headers["x-requested-with"] === "fetch" ||
  req.accepts(["html", "json"]) === "json";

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

router.get("/register", (req, res) => {
  if (req.session.user) return res.redirect("/");
  res.render("auth/register", {
    title: "Create your account",
    googleClientId: getGoogleClientId(),
  });
});
router.post("/register", async (req, res, next) => {
  try {
    const { name, username, email, password } = req.body;
    if (!name?.trim() || !username?.trim() || !email?.trim() || !password) {
      req.flash("error", "Please complete every field.");
      return res.redirect("/register");
    }
    if (password.length < 8) {
      req.flash("error", "Your password needs at least 8 characters.");
      return res.redirect("/register");
    }
    const normalizedUsername = username.trim().toLowerCase();
    if (!/^[a-z0-9_.]{3,24}$/.test(normalizedUsername)) {
      req.flash(
        "error",
        "Usernames can use 3–24 letters, numbers, dots, or underscores.",
      );
      return res.redirect("/register");
    }
    const existing = await User.findOne({
      $or: [
        { email: email.trim().toLowerCase() },
        { username: normalizedUsername },
      ],
    });
    if (existing) {
      req.flash("error", "That email or username is already in use.");
      return res.redirect("/register");
    }

    

    const user = await User.create({
      name: name.trim(),
      username: normalizedUsername,
      email: email.trim().toLowerCase(),
      passwordHash: await bcrypt.hash(password, 12),
    });
    req.session.user = buildSessionUser(user);
    req.flash("success", "Welcome to Frame. Your space is ready.");
    res.redirect("/");
  } catch (error) {
    next(error);
  }
});

router.get("/login", (req, res) => {
  if (req.session.user) return res.redirect("/");
  res.render("auth/login", {
    title: "Welcome back",
    googleClientId: getGoogleClientId(),
  });
});
router.post("/login", async (req, res, next) => {
  try {
    const user = await User.findOne({
      email: req.body.email?.trim().toLowerCase(),
    });
    if (
      !user ||
      !user.passwordHash ||
      !(await bcrypt.compare(req.body.password || "", user.passwordHash))
    ) {
      req.flash("error", "Email or password wasn’t recognised.");
      return res.redirect("/login");
    }
    req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.user = buildSessionUser(user);
      req.session.notice = {
        type: "success",
        text: `Good to see you, ${user.name.split(" ")[0]}.`,
      };
      res.redirect("/");
    });
  } catch (error) {
    next(error);
  }
});

router.post("/auth/google", async (req, res, next) => {
  try {
    const idToken = req.body?.credential || req.body?.idToken || "";
    const googleProfile = await verifyGoogleIdToken(idToken);

    let user = await User.findOne({ googleId: googleProfile.googleId });
    let isNewAccount = false;

    if (!user) {
      const existingByEmail = await User.findOne({ email: googleProfile.email });
      if (existingByEmail) {
        if (existingByEmail.googleId && existingByEmail.googleId !== googleProfile.googleId) {
          const message = "This email is already associated with another Google account.";
          if (wantsJson(req)) return res.status(409).json({ error: message });
          req.flash("error", message);
          return res.redirect("/login");
        }
        if (!existingByEmail.googleId) {
          const message = "An account with this email already exists using a password. Please sign in with your email and password.";
          if (wantsJson(req)) return res.status(409).json({ error: message });
          req.flash("error", message);
          return res.redirect("/login");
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
      req.session.user = buildSessionUser(user);
      const noticeText = isNewAccount
        ? "Welcome to Frame. Your space is ready."
        : `Good to see you, ${user.name.split(" ")[0]}.`;
      req.session.notice = { type: "success", text: noticeText };

      if (wantsJson(req)) {
        return res.json({ redirectUrl: "/" });
      }
      res.redirect("/");
    });
  } catch (error) {
    const message = error?.message || "Could not sign in with Google.";
    if (wantsJson(req)) {
      return res.status(401).json({ error: message });
    }
    req.flash("error", message);
    return res.redirect("/login");
  }
});

router.get("/forgot-password", (req, res) => {
  res.render("auth/forgot-password", { title: "Reset password" });
});

router.post("/forgot-password", async (req, res, next) => {
  try {
    const email = req.body.email?.trim().toLowerCase() || "";
    if (!email) {
      req.flash("error", "Please enter your email address.");
      return res.redirect("/forgot-password");
    }

    if (!allowResetRequest(req.ip || "", email)) {
      const rateMsg =
        "Too many password reset requests. Please wait a few minutes and try again.";
      delete req.session.notice;
      if (wantsJson(req)) {
        return res.status(429).json({ error: rateMsg });
      }
      return res.status(429).render("auth/forgot-password", {
        title: "Reset password",
        notice: { type: "error", text: rateMsg },
      });
    }

    const emailStatus = getEmailStatus();
    if (!emailStatus.configured) {
      console.warn(
        `Password reset email unavailable: SMTP settings missing or unconfigured (${emailStatus.missing.join(", ")}).`,
      );
      req.flash(
        "error",
        "Password reset emails are unavailable right now because email delivery is not configured.",
      );
      return res.redirect("/forgot-password");
    }

    try {
      await verifySmtpConfiguration();
    } catch (verifyError) {
      console.error(
        "SMTP verification failed for password reset:",
        redactEmailSecrets(verifyError?.message || "Verification failed"),
      );
      req.flash(
        "error",
        "We could not send a password reset email right now. Please try again later.",
      );
      return res.redirect("/forgot-password");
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
        req.flash(
          "error",
          "We could not send a password reset email right now. Please try again later.",
        );
        return res.redirect("/forgot-password");
      }
    }

    req.flash(
      "success",
      "If an account exists for that email address, we’ve sent a password reset link.",
    );
    return res.redirect("/forgot-password");
  } catch (error) {
    next(error);
  }
});

router.get("/reset-password/:token", async (req, res, next) => {
  try {
    const user = await findValidResetUser(req.params.token);
    if (!user) {
      req.flash(
        "error",
        "That reset link is invalid or has expired. Please request a new one.",
      );
      return res.redirect("/forgot-password");
    }
    res.render("auth/reset-password", {
      title: "Choose a new password",
      token: req.params.token,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/reset-password/:token", async (req, res, next) => {
  try {
    const user = await findValidResetUser(req.params.token);
    if (!user) {
      req.flash(
        "error",
        "That reset link is invalid or has expired. Please request a new one.",
      );
      return res.redirect("/forgot-password");
    }

    const { password = "", confirmPassword = "" } = req.body;
    const resetPath = `/reset-password/${encodeURIComponent(req.params.token)}`;
    if (password.length < 8) {
      req.flash("error", "Your password needs at least 8 characters.");
      return res.redirect(resetPath);
    }
    if (password !== confirmPassword) {
      req.flash("error", "Passwords do not match.");
      return res.redirect(resetPath);
    }

    user.passwordHash = await bcrypt.hash(password, 12);
    user.resetPasswordTokenHash = "";
    user.resetPasswordExpiresAt = null;
    user.sessionVersion = (user.sessionVersion || 0) + 1;
    await user.save();

    await invalidateUserStoredSessions(user._id || user.id);

    req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.notice = {
        type: "success",
        text: "Your password has been reset. Please sign in with your new password.",
      };
      res.redirect("/login");
    });
  } catch (error) {
    next(error);
  }
});

router.post("/logout", (req, res, next) =>
  req.session.destroy((error) =>
    error ? next(error) : res.redirect("/login"),
  ),
);
export default router;
