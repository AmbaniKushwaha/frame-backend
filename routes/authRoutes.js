import crypto from "node:crypto";
import { Router } from "express";
import bcrypt from "bcryptjs";
import User from "../models/User.js";
import { sendPasswordResetEmail } from "../config/mailer.js";

const router = Router();
const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

const hashResetToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

const buildSessionUser = (user) => ({
  id: user.id,
  name: user.name,
  username: user.username,
  avatar: user.avatar,
  theme: user.theme || "dark",
});

const findValidResetUser = (token) => {
  if (!token || typeof token !== "string") return Promise.resolve(null);
  return User.findOne({
    resetPasswordTokenHash: hashResetToken(token),
    resetPasswordExpiresAt: { $gt: new Date() },
  });
};

router.get("/register", (req, res) =>
  res.render("auth/register", { title: "Create your account" }),
);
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

router.get("/login", (req, res) =>
  res.render("auth/login", { title: "Welcome back" }),
);
router.post("/login", async (req, res, next) => {
  try {
    const user = await User.findOne({
      email: req.body.email?.trim().toLowerCase(),
    });
    if (
      !user ||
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

router.get("/forgot-password", (req, res) =>
  res.render("auth/forgot-password", { title: "Reset password" }),
);

router.post("/forgot-password", async (req, res, next) => {
  try {
    const email = req.body.email?.trim().toLowerCase();
    if (!email) {
      req.flash("error", "Please enter your email address.");
      return res.redirect("/forgot-password");
    }

    const user = await User.findOne({ email });
    if (user) {
      const rawToken = crypto.randomBytes(32).toString("hex");
      user.resetPasswordTokenHash = hashResetToken(rawToken);
      user.resetPasswordExpiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
      await user.save();

      const baseUrl =
        process.env.APP_URL?.trim().replace(/\/+$/, "") ||
        `${req.protocol}://${req.get("host")}`;
      const resetUrl = `${baseUrl}/reset-password/${rawToken}`;

      try {
        await sendPasswordResetEmail({
          to: user.email,
          name: user.name,
          resetUrl,
        });
      } catch (mailError) {
        console.error("Failed to send password reset email:", mailError.message);
      }
    }

    req.flash(
      "success",
      "If an account exists for that email address, we’ve sent a password reset link.",
    );
    res.redirect("/forgot-password");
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
    await user.save();

    req.flash("success", "Your password has been reset. You can sign in now.");
    res.redirect("/login");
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
