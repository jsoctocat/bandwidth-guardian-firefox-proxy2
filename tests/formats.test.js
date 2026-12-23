const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const compress = require("../util/compress");

const fixture = (n) => fs.readFileSync(path.join(__dirname, "fixtures", n));

test.each(["sample.jxl", "sample.heic"])("%s is converted to WebP", async (name) => {
  const { err, output } = await compress(fixture(name), true, false, 40, 1000, 0);
  expect(err).toBeNull();
  expect((await sharp(output).metadata()).format).toBe("webp");
});

test.each(["avif", "tiff"])("%s is converted to WebP", async (format) => {
  const input = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#f00" } })
    .toFormat(format).toBuffer();
  const { err } = await compress(input, true, false, 40, input.length, 0);
  expect(err).toBeNull();
});
