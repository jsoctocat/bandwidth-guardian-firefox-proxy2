const sharp = require("sharp");
const bmp   = require("bmp-js");

const MAX_PIXELS = 40_000_000;

// sharp (libvips) cannot read BMP ("Input buffer contains unsupported image format").
// BMPs are uncompressed and very large, so they are worth converting: decode them in
// pure JS, then hand sharp the raw RGBA pixels.
const isBmp = (buf) =>
  Buffer.isBuffer(buf) && buf.length > 54 && buf[0] === 0x42 && buf[1] === 0x4d; // "BM"

// BITMAPINFOHEADER: width at byte 18, height at byte 22 (negative height = top-down).
// Read from the header so oversized files are rejected BEFORE bmp-js allocates pixels.
function bmpDimensions(buf) {
  return { width: buf.readInt32LE(18), height: Math.abs(buf.readInt32LE(22)) };
}

function bmpToSharp(input) {
  const dims = bmpDimensions(input);
  if (dims.width <= 0 || dims.height <= 0 || dims.width * dims.height > MAX_PIXELS) {
    throw new Error("Invalid or oversized BMP dimensions");
  }

  const { width, height, data } = bmp.decode(input); // ABGR; alpha is 0 when unused

  const rgba = Buffer.allocUnsafe(width * height * 4);
  let hasAlpha = false;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] !== 0) {
      hasAlpha = true;
      break;
    }
  }
  for (let i = 0; i < data.length; i += 4) {
    rgba[i]     = data[i + 3];              // R
    rgba[i + 1] = data[i + 2];              // G
    rgba[i + 2] = data[i + 1];              // B
    rgba[i + 3] = hasAlpha ? data[i] : 255; // A (all-zero alpha means "unused", so opaque)
  }
  return sharp(rgba, { raw: { width, height, channels: 4 } });
}

// sharp's prebuilt binary can't decode HEIC (HEVC) or JPEG XL: decode those with WASM.
const isJxl = (b) =>
  Buffer.isBuffer(b) && b.length > 12 &&
  ((b[0] === 0xff && b[1] === 0x0a) || b.toString("latin1", 4, 8) === "JXL ");

function isHeic(b) {
  if (!Buffer.isBuffer(b) || b.length < 16 || b.toString("latin1", 4, 8) !== "ftyp") return false;
  const brands = b.toString("latin1", 8, Math.min(b.readUInt32BE(0), 64));
  return !/avif|avis/.test(brands) && /heic|heix|hevc|heim|heis|mif1/.test(brands);
}

function rawToSharp({ width, height, data }) {
  const pixels = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return sharp(pixels, { raw: { width, height, channels: 4 } });
}

async function heicToSharp(input) {
  const [image] = await require("heic-decode").all({ buffer: input });
  if (image.width * image.height > MAX_PIXELS) throw new Error("Oversized HEIC");
  return rawToSharp({ width: image.width, height: image.height, ...(await image.decode()) });
}

let jxlDecoder;
function loadJxl() {
  if (!jxlDecoder) {
    jxlDecoder = (async () => {
      // The Emscripten glue expects the browser's ImageData.
      globalThis.ImageData ||= class {
        constructor(data, width, height) { Object.assign(this, { data, width, height }); }
      };
      const { default: factory } = await import("@jsquash/jxl/codec/dec/jxl_dec.js");
      const wasm = require.resolve("@jsquash/jxl/codec/dec/jxl_dec.wasm");
      return factory({ wasmBinary: require("fs").readFileSync(wasm), noInitialRun: true });
    })();
  }
  return jxlDecoder;
}

async function jxlToSharp(input) {
  const image = (await loadJxl()).decode(input);
  if (!image) throw new Error("JPEG XL decoding failed");
  return rawToSharp(image);
}

function toSharp(input) {
  if (isBmp(input)) return bmpToSharp(input);
  if (isHeic(input)) return heicToSharp(input);
  if (isJxl(input)) return jxlToSharp(input);
  return sharp(input);
}

async function compress(input, useWebp, grayscale, quality, originalSize, maxWidth) {
  const format = useWebp ? "webp" : "jpeg";

  let pipeline;
  try {
    pipeline = await toSharp(input);
  } catch (err) {
    return { err };
  }

  if (maxWidth > 0) {
    pipeline = pipeline.resize({
      width:              maxWidth,
      withoutEnlargement: true,
      fit:                "inside",
    });
  }

  // JPEG has no alpha channel: without this, transparent pixels come out black.
  if (!useWebp) pipeline = pipeline.flatten({ background: "#ffffff" });

  const formatOptions = useWebp
    ? { quality }
    : { quality, progressive: true, optimizeScans: true };

  return pipeline
    .grayscale(grayscale)
    .toFormat(format, formatOptions)
    .toBuffer({ resolveWithObject: true })
    .then(({ data, info }) => ({
      err: null,
      headers: {
        "content-type":    `image/${format}`,
        "content-length":  info.size,
        "x-original-size": originalSize,
        "x-bytes-saved":   originalSize - info.size,
      },
      output: data,
    }))
    .catch((err) => ({ err }));
}

module.exports = compress;
