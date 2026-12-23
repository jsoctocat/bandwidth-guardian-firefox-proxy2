const sharp = require("sharp");
const compress = require("../util/compress");

// Minimal BMP writer (24 or 32 bit, BI_RGB, bottom-up) so the tests need no fixtures.
// pixel(x, y) returns [r, g, b, a]; y = 0 is the TOP row of the picture.
function makeBmp(width, height, bpp, pixel) {
  const rowSize = Math.ceil((bpp * width) / 32) * 4;
  const buf = Buffer.alloc(54 + rowSize * height);
  buf.write("BM", 0); buf.writeUInt32LE(buf.length, 2); buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14); buf.writeInt32LE(width, 18); buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26); buf.writeUInt16LE(bpp, 28); buf.writeUInt32LE(rowSize * height, 34);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [r, g, b, a = 0] = pixel(x, y);
    const o = 54 + (height - 1 - y) * rowSize + x * (bpp / 8);
    buf[o] = b; buf[o + 1] = g; buf[o + 2] = r;
    if (bpp === 32) buf[o + 3] = a;
  }
  return buf;
}

const px = async (output, x, y) => {
  const { data, info } = await sharp(output).raw().toBuffer({ resolveWithObject: true });
  const o = (y * info.width + x) * info.channels;
  return [data[o], data[o + 1], data[o + 2]];
};

describe("BMP input", () => {
  for (const bpp of [24, 32]) {
    test(`${bpp}-bit BMP is converted to WebP with correct colours`, async () => {
      const input = makeBmp(40, 30, bpp, () => [255, 0, 0]);
      const { err, output, headers } = await compress(input, true, false, 80, input.length, 0);
      expect(err).toBeNull();
      expect(headers["content-type"]).toBe("image/webp");
      expect(output.length).toBeLessThan(input.length);
      const [r, g, b] = await px(output, 0, 0);
      expect(r).toBeGreaterThan(200);
      expect(g).toBeLessThan(60);
      expect(b).toBeLessThan(60);
    });
  }

  test("row order is preserved (top red, bottom blue)", async () => {
    const input = makeBmp(40, 40, 24, (x, y) => (y < 20 ? [255, 0, 0] : [0, 0, 255]));
    const { err, output } = await compress(input, true, false, 90, input.length, 0);
    expect(err).toBeNull();
    const top = await px(output, 20, 2);
    const bottom = await px(output, 20, 37);
    expect(top[0]).toBeGreaterThan(200);     // red on top
    expect(top[2]).toBeLessThan(60);
    expect(bottom[2]).toBeGreaterThan(200);  // blue at the bottom
    expect(bottom[0]).toBeLessThan(60);
  });

  test("JPEG output and max_width resize work for BMP", async () => {
    const input = makeBmp(200, 100, 24, () => [0, 0, 255]);
    const { err, output, headers } = await compress(input, false, true, 50, input.length, 50);
    expect(err).toBeNull();
    expect(headers["content-type"]).toBe("image/jpeg");
    expect((await sharp(output).metadata()).width).toBe(50);
  });

  test("transparent 32-bit BMP becomes white (not black) in JPEG", async () => {
    // left half opaque red, right half fully transparent
    const input = makeBmp(40, 20, 32, (x) => (x < 20 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
    const { err, output } = await compress(input, false, false, 95, input.length, 0);
    expect(err).toBeNull();
    const left = await px(output, 5, 10);
    const right = await px(output, 35, 10);
    expect(left[0]).toBeGreaterThan(200);
    expect(left[1]).toBeLessThan(80);
    expect(right.every((v) => v > 220)).toBe(true);
  });

  test("oversized dimensions in the header are rejected before decoding", async () => {
    const huge = Buffer.alloc(200);
    huge.write("BM", 0); huge.writeUInt32LE(54, 10); huge.writeUInt32LE(40, 14);
    huge.writeInt32LE(100000, 18); huge.writeInt32LE(100000, 22);
    huge.writeUInt16LE(1, 26); huge.writeUInt16LE(24, 28);
    const { err } = await compress(huge, true, false, 40, huge.length, 0);
    expect(err).toBeTruthy();
    expect(String(err.message)).toMatch(/oversized/i);
  });

  test("corrupt BMP returns an error object instead of throwing", async () => {
    const bad = Buffer.concat([Buffer.from("BM"), Buffer.alloc(100)]);
    const { err } = await compress(bad, true, false, 40, bad.length, 0);
    expect(err).toBeTruthy();
  });

  test("non-BMP images still go through sharp unchanged", async () => {
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#00f" } }).png().toBuffer();
    const { err, headers } = await compress(png, true, false, 40, png.length, 0);
    expect(err).toBeNull();
    expect(headers["content-type"]).toBe("image/webp");
  });

  test("transparent PNG becomes white (not black) in JPEG mode", async () => {
    const png = await sharp({ create: { width: 10, height: 10, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const { err, output } = await compress(png, false, false, 90, png.length, 0);
    expect(err).toBeNull();
    expect((await px(output, 5, 5)).every((v) => v > 220)).toBe(true);
  });
});
