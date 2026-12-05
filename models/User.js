import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    username: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      minlength: 3,
      maxlength: 24,
      match: /^[a-z0-9_.]+$/,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: { type: String, default: "" },
    googleId: { type: String, unique: true, sparse: true, default: undefined },
    authProvider: {
      type: String,
      enum: ["local", "google"],
      default: "local",
    },
    bio: { type: String, trim: true, maxlength: 160, default: "" },
    avatar: { type: String, default: "" },
    avatarFileId: { type: String, default: "" },
    theme: {
      type: String,
      enum: ["light", "dark", "system"],
      default: "dark",
    },
    followers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    following: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    resetPasswordTokenHash: { type: String, default: "" },
    resetPasswordExpiresAt: { type: Date, default: null },
    sessionVersion: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export default mongoose.model("User", userSchema);
