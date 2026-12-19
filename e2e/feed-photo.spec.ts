// A newsfeed photo straight off a phone camera, in a browser on the built server (SYE-89): a photo over 8 MB is shrunk
// in the browser (resizeImage: 2048px, the feed's limit) before it is sent, so the post goes through well under the
// 5 MB a photo may be and the stored photo is at most 2048px a side; one the browser can't shrink is refused in the
// page, and nothing is sent. The limits on the server (before the body is read, and at the edge) are in
// test-built/body-limit.test.ts.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startWorld, type World } from "./demo-world";

const MB = 1024 * 1024;
let world: World;
let page: Page;
const dir = mkdtempSync(join(tmpdir(), "twc-feed-photo-"));
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async ({ browser }) => {
  world = await startWorld();
  page = await world.signIn(browser, world.member(1).email);
});
test.afterAll(async () => {
  await page?.context().close();
  await world?.stop();
  rmSync(dir, { recursive: true, force: true });
});

/** A camera-sized JPEG of noise (which compresses badly, like a real photo's detail), drawn by the browser itself. */
async function cameraPhoto(): Promise<string> {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 6000;
    canvas.height = 4000;
    const context = canvas.getContext("2d")!;
    const tile = context.createImageData(1000, 1000);
    for (let i = 0; i < tile.data.length; i++) tile.data[i] = (i % 4 === 3) ? 255 : Math.floor(Math.random() * 256);
    for (let x = 0; x < 6; x++) for (let y = 0; y < 4; y++) context.putImageData(tile, x * 1000, y * 1000);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.95));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  });
  const file = join(dir, "IMG_0001.jpg");
  writeFileSync(file, Buffer.from(base64, "base64"));
  return file;
}

const composer = () => page.getByRole("form", { name: "Write a post" });

test("a photo over 8 MB is shrunk in the browser and posted: the upload is under 5 MB and the photo at most 2048px", async () => {
  await page.goto("/feed", { waitUntil: "networkidle" });
  const photo = await cameraPhoto();
  const { size } = await import("node:fs").then((fs) => fs.statSync(photo));
  expect(size).toBeGreaterThan(8 * MB);

  await composer().locator('input[type="file"]').setInputFiles(photo);
  await expect(composer().getByRole("list", { name: "Photos to post" }).getByRole("listitem")).toHaveCount(1);
  await composer().getByLabel("Describe photo 1 (optional)").fill("Noise from a camera");
  await composer().getByLabel("Post to every member").fill("A photo straight off the camera.");
  const [request] = await Promise.all([
    page.waitForRequest((r) => r.url().endsWith("/api/feed") && r.method() === "POST"),
    composer().getByRole("button", { name: "Post" }).click(),
  ]);
  const sent = request.postDataBuffer()?.length ?? 0;
  expect(sent).toBeGreaterThan(0);
  expect(sent).toBeLessThan(5 * MB);
  expect((await request.response())?.status()).toBe(200);

  const post = page.getByRole("article").filter({ hasText: "A photo straight off the camera." });
  const image = post.getByRole("img", { name: "Noise from a camera" });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);
  const [width, height] = await image.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]);
  expect(Math.max(width, height)).toBeLessThanOrEqual(2048);
  expect(Math.max(width, height)).toBeGreaterThan(1000);
});

test("a photo the browser can't shrink and that is over 5 MB is refused in the page, and nothing is sent", async () => {
  await page.goto("/feed", { waitUntil: "networkidle" });
  const broken = join(dir, "broken.jpg");
  writeFileSync(broken, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(9 * MB, 7)]));
  let posted = false;
  page.on("request", (r) => { if (r.url().endsWith("/api/feed") && r.method() === "POST") posted = true; });
  await composer().locator('input[type="file"]').setInputFiles(broken);
  await expect(composer().getByRole("alert")).toHaveText("That photo is over 5 MB. Please choose a smaller one.");
  await expect(composer().getByRole("list", { name: "Photos to post" })).toHaveCount(0);
  // Post stays pressable (the canvas's), and with nothing in the draft it only says so.
  await composer().getByRole("button", { name: "Post" }).click();
  await expect(composer().getByText("Write something first")).toBeVisible();
  expect(posted).toBe(false);
});
