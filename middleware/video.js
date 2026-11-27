const MAX_VIDEO_DURATION_SECONDS = 90;

const readMp4Duration = (buffer) => {
  if (buffer.length < 16 || buffer.toString('ascii', 4, 8) !== 'ftyp') {
    throw new Error('Please choose a valid MP4 or WebM video.');
  }

  let offset = 0;
  let moovStart = -1;
  let moovEnd = -1;

  while (offset + 8 <= buffer.length) {
    let size = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    let headerSize = 8;

    if (size === 1) {
      if (offset + 16 > buffer.length) break;
      size = Number(buffer.readBigUInt64BE(offset + 8));
      headerSize = 16;
    } else if (size === 0) {
      size = buffer.length - offset;
    }

    if (size < headerSize || offset + size > buffer.length) break;

    if (type === 'moov') {
      moovStart = offset + headerSize;
      moovEnd = offset + size;
      break;
    }
    offset += size;
  }

  if (moovStart === -1) {
    throw new Error('Could not read MP4 video duration.');
  }

  let childOffset = moovStart;
  while (childOffset + 8 <= moovEnd) {
    let size = buffer.readUInt32BE(childOffset);
    const type = buffer.toString('ascii', childOffset + 4, childOffset + 8);
    let headerSize = 8;

    if (size === 1) {
      if (childOffset + 16 > moovEnd) break;
      size = Number(buffer.readBigUInt64BE(childOffset + 8));
      headerSize = 16;
    } else if (size === 0) {
      size = moovEnd - childOffset;
    }

    if (size < headerSize || childOffset + size > moovEnd) break;

    if (type === 'mvhd') {
      const bodyOffset = childOffset + headerSize;
      if (bodyOffset + 20 > childOffset + size) break;
      const version = buffer.readUInt8(bodyOffset);

      if (version === 0) {
        const timescale = buffer.readUInt32BE(bodyOffset + 12);
        const duration = buffer.readUInt32BE(bodyOffset + 16);
        if (!timescale || !duration) break;
        return duration / timescale;
      }

      if (version === 1 && bodyOffset + 32 <= childOffset + size) {
        const timescale = buffer.readUInt32BE(bodyOffset + 20);
        const duration = Number(buffer.readBigUInt64BE(bodyOffset + 24));
        if (!timescale || !duration) break;
        return duration / timescale;
      }
    }

    childOffset += size;
  }

  throw new Error('Could not read MP4 video duration.');
};

const readVintId = (buffer, offset) => {
  if (offset >= buffer.length) return null;
  const first = buffer[offset];
  if (!first) return null;
  let length = 1;
  let mask = 0x80;
  while (length <= 4 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 4 || offset + length > buffer.length) return null;
  let value = 0;
  for (let i = 0; i < length; i += 1) {
    value = value * 256 + buffer[offset + i];
  }
  return { value, length };
};

const readVintSize = (buffer, offset) => {
  if (offset >= buffer.length) return null;
  const first = buffer[offset];
  if (!first) return null;
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > buffer.length) return null;

  let value = first & ~mask;
  let allOnes = value === mask - 1;
  for (let i = 1; i < length; i += 1) {
    const byte = buffer[offset + i];
    if (byte !== 0xff) allOnes = false;
    value = value * 256 + byte;
  }
  return { value: allOnes ? null : value, length };
};

const readWebmDuration = (buffer) => {
  if (
    buffer.length < 12 ||
    buffer[0] !== 0x1a ||
    buffer[1] !== 0x45 ||
    buffer[2] !== 0xdf ||
    buffer[3] !== 0xa3
  ) {
    throw new Error('Please choose a valid MP4 or WebM video.');
  }

  let offset = 0;
  let segmentStart = -1;
  let segmentEnd = buffer.length;

  while (offset < buffer.length) {
    const id = readVintId(buffer, offset);
    if (!id) break;
    const size = readVintSize(buffer, offset + id.length);
    if (!size) break;
    const dataStart = offset + id.length + size.length;
    const dataEnd = size.value === null ? buffer.length : Math.min(dataStart + size.value, buffer.length);

    if (id.value === 0x18538067) {
      segmentStart = dataStart;
      segmentEnd = dataEnd;
      break;
    }
    if (size.value === null || dataEnd <= offset) break;
    offset = dataEnd;
  }

  if (segmentStart === -1) {
    throw new Error('Could not read WebM video duration.');
  }

  let segOffset = segmentStart;
  let infoStart = -1;
  let infoEnd = -1;

  while (segOffset < segmentEnd) {
    const id = readVintId(buffer, segOffset);
    if (!id) break;
    const size = readVintSize(buffer, segOffset + id.length);
    if (!size) break;
    const dataStart = segOffset + id.length + size.length;
    const dataEnd = size.value === null ? segmentEnd : Math.min(dataStart + size.value, segmentEnd);

    if (id.value === 0x1549a966) {
      infoStart = dataStart;
      infoEnd = dataEnd;
      break;
    }
    if (size.value === null || dataEnd <= segOffset) break;
    segOffset = dataEnd;
  }

  if (infoStart === -1) {
    throw new Error('Could not read WebM video duration.');
  }

  let timecodeScale = 1_000_000;
  let rawDuration = null;
  let infoOffset = infoStart;

  while (infoOffset < infoEnd) {
    const id = readVintId(buffer, infoOffset);
    if (!id) break;
    const size = readVintSize(buffer, infoOffset + id.length);
    if (!size || size.value === null) break;
    const dataStart = infoOffset + id.length + size.length;
    const dataEnd = dataStart + size.value;
    if (dataEnd > infoEnd) break;

    if (id.value === 0x2ad7b1 && size.value >= 1 && size.value <= 8) {
      let scale = 0;
      for (let i = dataStart; i < dataEnd; i += 1) {
        scale = scale * 256 + buffer[i];
      }
      if (scale > 0) timecodeScale = scale;
    } else if (id.value === 0x4489) {
      if (size.value === 4) rawDuration = buffer.readFloatBE(dataStart);
      if (size.value === 8) rawDuration = buffer.readDoubleBE(dataStart);
    }

    infoOffset = dataEnd;
  }

  if (!Number.isFinite(rawDuration) || rawDuration <= 0) {
    throw new Error('Could not read WebM video duration.');
  }

  return (rawDuration * timecodeScale) / 1_000_000_000;
};

export const getVideoDurationSeconds = (file) => {
  if (!file?.buffer?.length) {
    throw new Error('Please choose a valid MP4 or WebM video.');
  }
  if (file.mimetype === 'video/mp4') return readMp4Duration(file.buffer);
  if (file.mimetype === 'video/webm') return readWebmDuration(file.buffer);
  throw new Error('Please choose an MP4 or WebM video.');
};

export const validateVideoDuration = (file, maxSeconds = MAX_VIDEO_DURATION_SECONDS) => {
  const duration = getVideoDurationSeconds(file);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Could not read video duration.');
  }
  if (duration > maxSeconds) {
    throw new Error(`Videos must be ${maxSeconds} seconds or shorter.`);
  }
  return duration;
};

export { MAX_VIDEO_DURATION_SECONDS };
