import crypto from "node:crypto";
import { Router } from "express";
import bcrypt from "bcryptjs";
import User from "../models/User.js";
import { getGoogleClientId, verifyGoogleIdToken } from "../config/googleAuth.js";

const router = Router();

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

router.post("/logout", (req, res, next) =>
  req.session.destroy((error) =>
    error ? next(error) : res.redirect("/login"),
  ),
);
export default router;
