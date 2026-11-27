import multer from 'multer';

const MAX_POST_PHOTOS = 10;
const MAX_IMAGE_SIZE = 8 * 1024 * 1024;
const MAX_FILE_SIZE = MAX_IMAGE_SIZE;
const MAX_VIDEO_SIZE_MB = Number(process.env.MAX_VIDEO_SIZE_MB || 50);
const MAX_VIDEO_SIZE = Math.max(1, MAX_VIDEO_SIZE_MB) * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const ALLOWED_VIDEO_TYPES = new Set(['video/mp4', 'video/webm']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_SIZE, files: MAX_POST_PHOTOS },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) return cb(new Error('Please choose JPEG, PNG, WebP, or GIF images.'));
    cb(null, true);
  },
});

const postMediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_VIDEO_SIZE, files: MAX_POST_PHOTOS + 1 },
  fileFilter: (req, file, cb) => {
    if (file.fieldname === 'video') {
      if (!ALLOWED_VIDEO_TYPES.has(file.mimetype)) {
        return cb(new Error('Please choose an MP4 or WebM video.'));
      }
      return cb(null, true);
    }
    if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) {
      return cb(new Error('Please choose JPEG, PNG, WebP, or GIF images.'));
    }
    cb(null, true);
  },
});

export {
  MAX_POST_PHOTOS,
  MAX_FILE_SIZE,
  MAX_IMAGE_SIZE,
  MAX_VIDEO_SIZE,
  MAX_VIDEO_SIZE_MB,
  ALLOWED_IMAGE_TYPES,
  ALLOWED_VIDEO_TYPES,
  postMediaUpload,
};
export default upload;
