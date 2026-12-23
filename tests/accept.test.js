jest.mock("node-fetch", () => jest.fn(async () => ({ ok: false, status: 404 })));
const fetch = require("node-fetch");
const { handler } = require("../functions/index");

test("browser Accept header (with image/jxl) is not forwarded upstream", async () => {
  await handler({
    httpMethod: "GET",
    headers: { accept: "image/avif,image/jxl,image/webp,*/*;q=0.5" },
    queryStringParameters: { url: "https://example.com/a.jpg" },
  });
  const sent = fetch.mock.calls[0][1].headers.accept;
  expect(sent).not.toMatch(/jxl/);
  expect(sent).toMatch(/image\/webp/);
});
