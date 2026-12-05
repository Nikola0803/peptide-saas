// Pure helpers for the Analytics collector: traffic-channel rules, user-agent
// parsing and bot detection. No DB access, so scripts/test-analytics.ts can
// exercise them directly.

export const CHANNELS = [
  "Direct",
  "Organic Search",
  "Paid Search",
  "Social",
  "Paid Social",
  "Email",
  "Affiliate",
  "Referral",
] as const;
export type Channel = (typeof CHANNELS)[number];

export type TouchSource = {
  channel: Channel;
  source: string;
  medium: string | null;
  campaign: string | null;
  term: string | null;
  content: string | null;
  referrer: string | null; // host
};

const SEARCH_HOSTS = [
  "google.", "bing.com", "duckduckgo.com", "search.yahoo.", "yahoo.com", "yandex.", "ecosia.org",
  "search.brave.com", "baidu.com", "startpage.com", "qwant.com", "perplexity.ai", "chatgpt.com",
];
const SOCIAL_HOSTS = [
  "facebook.com", "fb.com", "fb.me", "instagram.com", "t.co", "twitter.com", "x.com", "reddit.com",
  "tiktok.com", "youtube.com", "youtu.be", "t.me", "telegram.org", "linkedin.com", "lnkd.in",
  "pinterest.", "snapchat.com", "threads.net", "discord.com", "discord.gg", "whatsapp.com", "wa.me",
];
const EMAIL_HOSTS = ["mail.google.com", "outlook.live.com", "outlook.office.com", "mail.yahoo.com", "omnisend.com", "klaviyo.com"];
// Hosts that are part of the checkout itself (payment pages bouncing the
// buyer back). A hit from these is the same visit, not a new referral.
const INTERNAL_HOSTS = ["niftipay", "allscale.io", "stripe.com", "paypal.com", "evlvpeptides.com", "evlvpeptides.com.au"];

const AI_HOSTS = ["chatgpt.com", "perplexity.ai", "gemini.google.com", "claude.ai", "copilot.microsoft.com"];

function hostMatches(host: string, list: string[]): boolean {
  return list.some((h) => (h.endsWith(".") ? host.includes(h) : host === h || host.endsWith("." + h)));
}

export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function isInternalHost(host: string | null, siteHost: string | null): boolean {
  if (!host) return false;
  if (siteHost && (host === siteHost || host.endsWith("." + siteHost) || siteHost.endsWith("." + host))) return true;
  return INTERNAL_HOSTS.some((h) => host === h || host.endsWith("." + h) || host.includes(h + "."));
}

const clean = (v: string | null | undefined, max = 120): string | null => {
  const t = v?.trim().toLowerCase();
  return t ? t.slice(0, max) : null;
};

/**
 * Decide where a visit came from, GA-style: UTM tags win, then ad click ids,
 * then the referrer host. `ref` (affiliate code param used by the site) is
 * treated as an affiliate visit.
 */
export function classifyTouch(pageUrl: string | null | undefined, referrerUrl: string | null | undefined): TouchSource {
  let params = new URLSearchParams();
  let siteHost: string | null = null;
  try {
    const u = new URL(pageUrl ?? "");
    params = u.searchParams;
    siteHost = u.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    /* no url */
  }
  const refHost = hostOf(referrerUrl);
  const externalRef = refHost && !isInternalHost(refHost, siteHost) ? refHost : null;

  const utmSource = clean(params.get("utm_source"));
  const medium = clean(params.get("utm_medium"));
  const campaign = clean(params.get("utm_campaign"), 160);
  const term = clean(params.get("utm_term"));
  const content = clean(params.get("utm_content"));
  const hasGclid = params.has("gclid") || params.has("gbraid") || params.has("wbraid") || params.has("msclkid");
  const hasSocialClick = params.has("fbclid") || params.has("ttclid") || params.has("twclid") || params.has("rdt_cid");
  const affiliateRef = clean(params.get("ref") ?? params.get("aff") ?? params.get("via"));

  const base = { medium, campaign, term, content, referrer: externalRef };
  const paidMedium = medium ? /^(cpc|ppc|paid|paidsearch|paid_search|cpm|cpv|display|ads?|paid[-_ ]?social|paidsocial)$/.test(medium) : false;

  if (utmSource || medium) {
    const source = utmSource ?? externalRef ?? "unknown";
    const socialish = hostMatches(source, SOCIAL_HOSTS) || /^(fb|facebook|ig|instagram|meta|tiktok|tt|twitter|x|reddit|youtube|yt|telegram|tg|snapchat|pinterest|linkedin|discord)$/.test(source);
    let channel: Channel;
    if (medium && /e-?mail|newsletter/.test(medium)) channel = "Email";
    else if (/omnisend|klaviyo|mailchimp|smartlead|sendgrid|email/.test(source)) channel = "Email";
    else if (medium && /affiliate|partner|referral_program|ambassador/.test(medium)) channel = "Affiliate";
    else if (paidMedium && (socialish || /social/.test(medium ?? ""))) channel = "Paid Social";
    else if (paidMedium || hasGclid) channel = "Paid Search";
    else if (socialish || (medium && /social|sms|dm/.test(medium))) channel = "Social";
    else if (medium === "organic") channel = "Organic Search";
    else channel = "Referral";
    return { channel, source, ...base };
  }
  if (hasGclid) return { channel: "Paid Search", source: externalRef ?? "google", ...base, medium: "cpc" };
  if (hasSocialClick) {
    const src = externalRef ?? (params.has("ttclid") ? "tiktok.com" : params.has("fbclid") ? "facebook.com" : "social");
    return { channel: "Social", source: src, ...base };
  }
  if (affiliateRef) return { channel: "Affiliate", source: externalRef ?? "affiliate", ...base, medium: "affiliate", campaign: affiliateRef };
  if (externalRef) {
    if (hostMatches(externalRef, AI_HOSTS)) return { channel: "Referral", source: externalRef, ...base, medium: "ai" };
    if (hostMatches(externalRef, SEARCH_HOSTS)) return { channel: "Organic Search", source: externalRef, ...base, medium: "organic" };
    if (hostMatches(externalRef, EMAIL_HOSTS)) return { channel: "Email", source: externalRef, ...base };
    if (hostMatches(externalRef, SOCIAL_HOSTS)) return { channel: "Social", source: externalRef, ...base };
    return { channel: "Referral", source: externalRef, ...base };
  }
  return { channel: "Direct", source: "direct", ...base };
}

/** Path only, no query string (keeps tables groupable and drops PII in params). */
export function pathOf(url: string | null | undefined, withHash = false): string {
  if (!url) return "/";
  try {
    const u = new URL(url);
    const p = u.pathname || "/";
    const base = p.length > 1 ? p.replace(/\/+$/, "") : p;
    return (withHash && u.hash.length > 1 ? base + u.hash : base).slice(0, 300);
  } catch {
    return "/";
  }
}

const BOT_RE =
  /bot|crawl|spider|slurp|bingpreview|mediapartners|facebookexternalhit|facebot|embedly|quora link preview|showyoubot|outbrain|pinterest\/0\.|vkshare|w3c_validator|whatsapp|telegrambot|discordbot|slackbot|redditbot|applebot|yandex|baiduspider|duckduckbot|semrush|ahrefs|mj12|dotbot|petalbot|bytespider|gptbot|claudebot|anthropic|perplexitybot|ccbot|headless|phantomjs|puppeteer|playwright|selenium|lighthouse|pagespeed|chrome-lighthouse|gtmetrix|pingdom|uptimerobot|statuscake|python-requests|python-urllib|curl\/|wget|go-http-client|node-fetch|axios|okhttp|java\/|libwww|httpclient|scrapy|cypress/i;

export function isBot(userAgent: string | null | undefined): boolean {
  if (!userAgent || userAgent.length < 20) return true;
  return BOT_RE.test(userAgent);
}

export function parseUserAgent(ua: string | null | undefined): { device: string; browser: string; os: string } {
  const s = ua ?? "";
  const device = /ipad|tablet|kindle|silk|playbook|(android(?!.*mobile))/i.test(s)
    ? "tablet"
    : /mobi|iphone|ipod|android|blackberry|opera mini|iemobile/i.test(s)
      ? "mobile"
      : "desktop";
  const browser = /edg\//i.test(s)
    ? "Edge"
    : /opr\/|opera/i.test(s)
      ? "Opera"
      : /samsungbrowser/i.test(s)
        ? "Samsung Internet"
        : /fban|fbav|instagram/i.test(s)
          ? "In-app (Meta)"
          : /tiktok|musical_ly|bytedance/i.test(s)
            ? "In-app (TikTok)"
            : /crios|chrome\//i.test(s)
              ? "Chrome"
              : /fxios|firefox\//i.test(s)
                ? "Firefox"
                : /safari\//i.test(s)
                  ? "Safari"
                  : "Other";
  const os = /windows/i.test(s)
    ? "Windows"
    : /iphone|ipad|ipod/i.test(s)
      ? "iOS"
      : /android/i.test(s)
        ? "Android"
        : /mac os x|macintosh/i.test(s)
          ? "macOS"
          : /cros/i.test(s)
            ? "ChromeOS"
            : /linux/i.test(s)
              ? "Linux"
              : "Other";
  return { device, browser, os };
}

export function hostnameOf(url: string | null | undefined): string | null {
  try {
    return url ? new URL(url).hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Wildcard path match: "/admin/*" matches /admin and anything below; "*" anywhere is a wildcard. */
export function pathMatches(pattern: string, path: string): boolean {
  const p = pattern.trim();
  if (!p) return false;
  if (!p.includes("*")) return p.replace(/\/+$/, "") === path.replace(/\/+$/, "") || (p === "/" && path === "/");
  const re = new RegExp("^" + p.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
  return re.test(path) || (p.endsWith("/*") && path === p.slice(0, -2));
}
