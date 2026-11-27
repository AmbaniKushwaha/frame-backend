import crypto from 'node:crypto';
import path from 'node:path';
import ImageKit, { toFile } from '@imagekit/nodejs';

let cachedClient = null;
let cachedPrivateKey = null;

const getImageKitConfig = () => {
  const publicKey = process.env.IMAGEKIT_PUBLIC_KEY?.trim();
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY?.trim();
  const urlEndpoint = process.env.IMAGEKIT_URL_ENDPOINT?.trim();

  if (!publicKey || !privateKey || !urlEndpoint) {
    throw new Error(
      'ImageKit credentials are missing. Set IMAGEKIT_PUBLIC_KEY, IMAGEKIT_PRIVATE_KEY, and IMAGEKIT_URL_ENDPOINT in .env.',
    );
  }

  return { publicKey, privateKey, urlEndpoint };
};

const getImageKitClient = () => {
  const { privateKey } = getImageKitConfig();
  if (!cachedClient || cachedPrivateKey !== privateKey) {
    cachedClient = new ImageKit({ privateKey });
    cachedPrivateKey = privateKey;
  }
  return cachedClient;
};

const EXTENSION_BY_MIME = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
};

const buildFileName = (originalName = '', mimetype = '') => {
  const ext = path.extname(originalName).toLowerCase() || EXTENSION_BY_MIME[mimetype] || '.jpg';
  return `${crypto.randomUUID()}${ext}`;
};

export const uploadImageToImageKit = async (file, folder = '/frame') => {
  const client = getImageKitClient();
  const fileName = buildFileName(file.originalname, file.mimetype);
  const uploadable = await toFile(file.buffer, fileName, { type: file.mimetype });
  const response = await client.files.upload({
    file: uploadable,
    fileName,
    folder,
  });

  if (!response?.url || !response?.fileId) {
    throw new Error('ImageKit upload did not return a file URL and file ID.');
  }

  return {
    url: response.url,
    fileId: response.fileId,
  };
};

export const deleteImageFromImageKit = async (fileId) => {
  if (!fileId) return;
  try {
    const client = getImageKitClient();
    await client.files.delete(fileId);
  } catch (error) {
    if (error?.status === 404) return;
    console.error(`Could not delete ImageKit file ${fileId}:`, error.message);
  }
};

export const deleteImagesFromImageKit = (fileIds = []) =>
  Promise.all(fileIds.filter(Boolean).map((fileId) => deleteImageFromImageKit(fileId)));

export const isImageKitError = (error) =>
  error instanceof ImageKit.ImageKitError || Boolean(error?.message?.startsWith('ImageKit'));

export const uploadImagesToImageKit = async (files = [], folder = '/frame') => {
  const uploaded = [];
  try {
    for (const file of files) {
      const asset = await uploadImageToImageKit(file, folder);
      uploaded.push(asset);
    }
    return uploaded;
  } catch (error) {
    await deleteImagesFromImageKit(uploaded.map((item) => item.fileId));
    throw error;
  }
};
