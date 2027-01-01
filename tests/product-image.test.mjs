// Tests for /api/product-image and the picture helpers. Run with: npm test
// Nothing here touches the network: fetch is replaced and "Supabase" is a recorder.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { fitWithin, pictureMissing, pictureSrc } from "../src/crm/product-picture.js";

const PROJECT = "apt-test-project";
const GOOGLE_KEYS = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
process.env.VITE_FIREBASE_PROJECT_ID = PROJECT;
process.env.SUPABASE_URL = "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";

const google = generateKeyPairSync("rsa", { modulusLength: 2048 });
const attacker = generateKeyPairSync("rsa", { modulusLength: 2048 });
let uploads = [];
let storageStatus = 200;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url ?? input);
  if (url === GOOGLE_KEYS) {
    return new Response(JSON.stringify({ k1: google.publicKey.export({ type: "spki", format: "pem" }) }), { headers: { "cache-control": "max-age=3600" } });
  }
  uploads.push({ url, method: init.method, body: init.body });
  return new Response(JSON.stringify(storageStatus === 200 ? { Key: "x", Id: "x" } : { message: "secret detail", error: "x", statusCode: "500" }), { status: storageStatus, headers: { "content-type": "application/json" } });
};
const { default: handler, sniffImage, MAX_BYTES } = await import("../api/product-image.js");

const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
function token(overrides = {}, key = google.privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: "RS256", kid: "k1", typ: "JWT" })}.${b64({
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: "u1", auth_time: now - 30, iat: now - 30, exp: now + 3600,
    email: "hameedj708@gmail.com", email_verified: true, ...overrides })}`;
  return `${head}.${sign("RSA-SHA256", Buffer.from(head), key).toString("base64url")}`;
}
async function call({ body, auth = token(), method = "POST", headers = {} } = {}) {
  const req = { method, body, headers: { host: "apt.assorted.group", ...(auth ? { authorization: `Bearer ${auth}` } : {}), ...headers } };
  const res = { statusCode: 200, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; }, end() { return this; } };
  await handler(req, res);
  return res;
}
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
const WEBP = Buffer.concat([Buffer.from("RIFF1234WEBPVP8 "), Buffer.alloc(200, 1)]);
beforeEach(() => { uploads = []; storageStatus = 200; });

test("nothing is stored without a valid sign-in from an approved, verified address", async () => {
  const body = { image: JPEG.toString("base64") };
  assert.equal((await call({ body, auth: null })).statusCode, 401);
  assert.equal((await call({ body, auth: "junk" })).statusCode, 401);
  assert.equal((await call({ body, auth: token({}, attacker.privateKey) })).statusCode, 401);
  assert.equal((await call({ body, auth: token({ exp: 1000 }) })).statusCode, 401);
  assert.equal((await call({ body, auth: token({ email: "someone.else@gmail.com" }) })).statusCode, 403);
  assert.equal((await call({ body, auth: token({ email: "ahsanilyas35@gmail.com", email_verified: false }) })).statusCode, 403);
  assert.equal((await call({ body, headers: { origin: "https://evil.example" } })).statusCode, 403);
  assert.equal((await call({ body, method: "GET" })).statusCode, 405);
  assert.deepEqual(uploads, []);
});

test("a picture is stored under a new name each time and its public address comes back", async () => {
  const body = { image: JPEG.toString("base64") };
  const a = await call({ body }), b = await call({ body });
  assert.equal(a.statusCode, 200);
  assert.match(a.body.data.url, /^http:\/\/supabase\.test\/storage\/v1\/object\/public\/product-images\/crm\/[0-9a-f-]{36}\.jpg$/);
  assert.notEqual(a.body.data.url, b.body.data.url);
  assert.equal(uploads.length, 2);
  assert.match(uploads[0].url, /\/storage\/v1\/object\/product-images\/crm\//);
});

test("only real pictures up to 2 MB are accepted, whatever the caller says", async () => {
  assert.equal(sniffImage(JPEG).ext, "jpg");
  assert.equal(sniffImage(PNG).ext, "png");
  assert.equal(sniffImage(WEBP).ext, "webp");
  for (const image of [undefined, "", 5, Buffer.from("<svg onload=alert(1)></svg>").toString("base64"), Buffer.from("<!doctype html><script>").toString("base64")]) {
    assert.equal((await call({ body: { image } })).statusCode, 400);
  }
  assert.equal((await call({ body: undefined })).statusCode, 400);
  const big = Buffer.concat([JPEG, Buffer.alloc(MAX_BYTES)]);
  assert.equal((await call({ body: { image: big.toString("base64") } })).statusCode, 413);
  assert.deepEqual(uploads, []);
});

test("a storage failure is reported without its inner detail", async () => {
  storageStatus = 500;
  const res = await call({ body: { image: JPEG.toString("base64") } });
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.success, false);
  assert.doesNotMatch(res.body.error, /secret/);
});

test("large photos shrink to fit and small ones are never enlarged", () => {
  assert.deepEqual(fitWithin(4000, 3000), { w: 1000, h: 750 });
  assert.deepEqual(fitWithin(3024, 4032), { w: 750, h: 1000 });
  assert.deepEqual(fitWithin(400, 300), { w: 400, h: 300 });
  assert.deepEqual(fitWithin(9000, 2), { w: 1000, h: 1 });
});

test("paths inside the rider app are shown from the rider app", () => {
  assert.equal(pictureSrc("/products/KRK-001.jpg"), "https://rider.assorted.group/products/KRK-001.jpg");
  assert.equal(pictureSrc("https://x.supabase.co/a.jpg"), "https://x.supabase.co/a.jpg");
  assert.equal(pictureSrc(null), "");
});

test("a picture is required only for a new product that riders would see", () => {
  assert.equal(pictureMissing({ isNew: true, active: true, hasPicture: false }), true);
  assert.equal(pictureMissing({ isNew: true, active: true, hasPicture: true }), false);
  assert.equal(pictureMissing({ isNew: true, active: false, hasPicture: false }), false);
  assert.equal(pictureMissing({ isNew: false, active: true, hasPicture: false }), false);
});
