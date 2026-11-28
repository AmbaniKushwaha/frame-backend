import mongoose from "mongoose";

const postImageSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    fileId: { type: String, required: true },
  },
  { _id: false },
);

const commentSchema = new mongoose.Schema(
  {
    author: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 300,
    },
  },
  { timestamps: true },
);

const postSchema = new mongoose.Schema(
  {
    author: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    mediaType: {
      type: String,
      enum: ["image", "video"],
      default: "image",
      index: true,
    },
    image: { type: String },
    images: {
      type: [String],
      default: [],
      validate: {
        validator: (value) => value.length <= 10,
        message: "You can upload up to 10 photos per post.",
      },
    },
    imageAssets: {
      type: [postImageSchema],
      default: [],
      validate: {
        validator: (value) => value.length <= 10,
        message: "You can upload up to 10 photos per post.",
      },
    },
    video: { type: String, default: "" },
    videoFileId: { type: String, default: "" },
    videoDuration: { type: Number, default: 0, max: 90 },
    caption: { type: String, trim: true, maxlength: 500, default: "" },
    submissionId: { type: String, default: undefined },
    likes: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
      default: [],
    },
    comments: {
      type: [commentSchema],
      default: [],
    },
  },
  { timestamps: true },
);

postSchema.index({ author: 1, submissionId: 1 }, { unique: true, sparse: true });

postSchema.pre("validate", function (next) {
  if (this.mediaType === "video") {
    if (!this.video) {
      this.invalidate("video", "A video file is required.");
    }
  } else if (!this.images?.length && !this.image) {
    this.invalidate("images", "At least one photo is required.");
  }
  next();
});

postSchema.virtual("isVideo").get(function () {
  return this.mediaType === "video" && Boolean(this.video);
});

postSchema.virtual("photos").get(function () {
  if (this.mediaType === "video") return [];
  if (Array.isArray(this.images) && this.images.length > 0) {
    return this.images;
  }
  return this.image ? [this.image] : [];
});

export default mongoose.model("Post", postSchema);
