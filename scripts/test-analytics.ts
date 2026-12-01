// npx tsx scripts/test-analytics.ts — checks the Analytics channel rules,
// bot filter and user-agent parsing (pure functions, no database).
import assert from "node:assert/strict";
import { classifyTouch, isBot, parseUserAgent, pathMatches, pathOf } from "../src/lib/analytics/classify";
import { parseFunnelSteps } from "../src/lib/analytics/reports";
import { normCity, normCountry, normState, TILE_LAYOUTS, US_STATES, AU_STATES } from "../src/lib/analytics/geo-names";
import { buildAssertion } from "../src/lib/analytics/search-console";
import { generateKeyPairSync, createVerify } from "node:crypto";

const site = "https://evlvpeptides.com";
const cases: [string, string | null, string, string][] = [
  [`${site}/`, null, "Direct", "direct"],
  [`${site}/shop`, "https://evlvpeptides.com/", "Direct", "direct"],
  [`${site}/shop`, "https://www.google.com/", "Organic Search", "google.com"],
  [`${site}/shop`, "https://duckduckgo.com/", "Organic Search", "duckduckgo.com"],
  [`${site}/shop?gclid=abc`, "https://www.google.com/", "Paid Search", "google.com"],
  [`${site}/shop?utm_source=google&utm_medium=cpc&utm_campaign=bf`, null, "Paid Search", "google"],
  [`${site}/shop?utm_source=omnisend&utm_medium=email&utm_campaign=bogo`, null, "Email", "omnisend"],
  [`${site}/shop?utm_source=facebook&utm_medium=paid_social`, null, "Paid Social", "facebook"],
  [`${site}/shop?utm_source=telegram&utm_medium=social`, null, "Social", "telegram"],
  [`${site}/shop?fbclid=xyz`, "https://l.facebook.com/", "Social", "l.facebook.com"],
  [`${site}/`, "https://t.me/", "Social", "t.me"],
  [`${site}/`, "https://www.reddit.com/r/peptides", "Social", "reddit.com"],
  [`${site}/`, "https://chatgpt.com/", "Referral", "chatgpt.com"],
  [`${site}/`, "https://some-forum.net/thread/1", "Referral", "some-forum.net"],
  [`${site}/?ref=MIKE10`, null, "Affiliate", "affiliate"],
  [`${site}/payment-return`, "https://checkout.niftipay.com/x", "Direct", "direct"],
];
for (const [url, ref, channel, source] of cases) {
  const t = classifyTouch(url, ref);
  assert.equal(t.channel, channel, `${url} <- ${ref}: channel ${t.channel}`);
  assert.equal(t.source, source, `${url} <- ${ref}: source ${t.source}`);
}
assert.equal(classifyTouch(`${site}/?utm_source=Omnisend&utm_campaign=BF%20Live`, null).campaign, "bf live");

const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const igApp = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0";
assert.equal(isBot(chrome), false);
assert.equal(isBot(iphone), false);
assert.equal(isBot("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"), true);
assert.equal(isBot("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0 Safari/537.36"), true);
assert.equal(isBot("curl/8.4.0"), true);
assert.equal(isBot(null), true);
assert.deepEqual(parseUserAgent(chrome), { device: "desktop", browser: "Chrome", os: "Windows" });
assert.deepEqual(parseUserAgent(iphone), { device: "mobile", browser: "Safari", os: "iOS" });
assert.equal(parseUserAgent(igApp).browser, "In-app (Meta)");
assert.equal(pathOf(`${site}/shop/bpc-157/?utm_source=x`), "/shop/bpc-157");
assert.equal(pathOf(`${site}/`), "/");

assert.equal(pathOf(`${site}/#/pricing`, true), "/#/pricing");
assert.equal(pathMatches("/admin/*", "/admin"), true);
assert.equal(pathMatches("/admin/*", "/admin/users"), true);
assert.equal(pathMatches("/admin/*", "/administrator"), false);
assert.equal(pathMatches("/shop/*", "/shop/bpc-157"), true);
assert.equal(pathMatches("/kits", "/kits/"), true);
assert.equal(pathMatches("/kits", "/kits/tier-2"), false);
assert.deepEqual(parseFunnelSteps("page:/kits\n/shop/*\ngoal:add_to_cart\norder_created"), [
  { type: "page", value: "/kits" },
  { type: "page", value: "/shop/*" },
  { type: "goal", value: "add_to_cart" },
  { type: "goal", value: "order_created" },
]);

// Sales map normalisation and tile layouts.
assert.equal(normCountry("United States"), "US");
assert.equal(normCountry("uk"), "GB");
assert.equal(normCountry(" au "), "AU");
assert.equal(normState("US", "California"), "CA");
assert.equal(normState("US", "tx"), "TX");
assert.equal(normState("AU", "New South Wales"), "NSW");
assert.equal(normState("AU", "vic"), "VIC");
assert.equal(normState("GB", "Kent"), "Kent");
assert.equal(normCity("  new   YORK "), "New York");
assert.equal(normCity("st. o'fallon"), "St. O'Fallon");
for (const code of Object.keys(US_STATES).filter((c) => c !== "PR")) assert.ok(TILE_LAYOUTS.US.tiles[code], `US tile for ${code}`);
for (const code of Object.keys(AU_STATES)) assert.ok(TILE_LAYOUTS.AU.tiles[code], `AU tile for ${code}`);
for (const layout of Object.values(TILE_LAYOUTS)) {
  const seen = new Set(Object.values(layout.tiles).map(([r, c]) => `${r},${c}`));
  assert.equal(seen.size, Object.keys(layout.tiles).length, "no two tiles share a cell");
}

// Search Console service-account JWT is signed correctly.
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const jwt = buildAssertion({ client_email: "sa@test.iam.gserviceaccount.com", private_key: pem }, 1_700_000_000);
const [h, c, sig] = jwt.split(".");
const claims = JSON.parse(Buffer.from(c, "base64url").toString());
assert.equal(claims.iss, "sa@test.iam.gserviceaccount.com");
assert.equal(claims.scope, "https://www.googleapis.com/auth/webmasters.readonly");
assert.equal(claims.exp - claims.iat, 3600);
assert.ok(createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(sig, "base64url")));

console.log(`analytics: ${cases.length} channel cases + UA/bot, sales map and Search Console checks passed`);
