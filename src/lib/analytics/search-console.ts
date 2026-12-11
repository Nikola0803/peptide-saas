import { createSign } from "crypto";

// Google Search Console (Search Analytics API) for Analytics → Search.
// Auth is a Google service account: put its JSON key (raw or base64) in
// GSC_SERVICE_ACCOUNT_JSON, then add the account's client_email as a user on
// the Search Console property. Read-only scope. Results cached for an hour.

type ServiceAccount = { client_email: string; private_key: string; token_uri?: string };
type OAuthConnection = { clientId: string; clientSecret: string; refreshToken: string };

function serviceAccount(): ServiceAccount | null {
  const raw = process.env.GSC_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    const sa = JSON.parse(json) as ServiceAccount;
    return sa.client_email && sa.private_key ? sa : null;
  } catch {
    return null;
  }
}

/**
 * Fallback for when Google Search Console rejects newly-created service
 * accounts as users. This is a normal OAuth refresh-token connection made by
 * a verified Search Console owner, with the same read-only scope as the
 * service-account route.
 */
function oauthConnection(): OAuthConnection | null {
  const clientId = process.env.GSC_OAUTH_CLIENT_ID?.trim();
  const clientSecret = process.env.GSC_OAUTH_CLIENT_SECRET?.trim();
  const refreshToken = process.env.GSC_OAUTH_REFRESH_TOKEN?.trim();
  return clientId && clientSecret && refreshToken ? { clientId, clientSecret, refreshToken } : null;
}

export function gscConfigured(): boolean {
  return oauthConnection() !== null || serviceAccount() !== null;
}

export function gscAccountEmail(): string | null {
  return serviceAccount()?.client_email ?? (oauthConnection() ? "the connected Google account" : null);
}

export function gscAuthMethod(): "oauth" | "service-account" | null {
  return oauthConnection() ? "oauth" : serviceAccount() ? "service-account" : null;
}

const b64url = (v: string | Buffer) => Buffer.from(v).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

/** Signed JWT assertion for Google's OAuth token endpoint (exported for tests). */
export function buildAssertion(sa: ServiceAccount, nowSec = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/webmasters.readonly",
      aud: sa.token_uri ?? "https://oauth2.googleapis.com/token",
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`;
}

let token: { value: string; exp: number } | null = null;

async function accessToken(): Promise<string> {
  if (token && Date.now() < token.exp) return token.value;
  const oauth = oauthConnection();
  if (oauth) {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: oauth.clientId,
        client_secret: oauth.clientSecret,
        refresh_token: oauth.refreshToken,
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
    if (!res.ok || !data.access_token) throw new Error(`Google OAuth sign-in failed: ${data.error_description ?? res.status}`);
    token = { value: data.access_token, exp: Date.now() + ((data.expires_in ?? 3600) - 120) * 1000 };
    return token.value;
  }
  const sa = serviceAccount();
  if (!sa) throw new Error("Google Search Console credentials are not configured");
  const res = await fetch(sa.token_uri ?? "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: buildAssertion(sa) }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !data.access_token) throw new Error(`Google sign-in failed: ${data.error_description ?? res.status}`);
  token = { value: data.access_token, exp: Date.now() + ((data.expires_in ?? 3600) - 120) * 1000 };
  return token.value;
}

export type GscRow = { keys: string[]; clicks: number; impressions: number; ctr: number; position: number };

const cache = new Map<string, { at: number; rows: GscRow[] }>();

export async function gscQuery(
  property: string,
  start: string,
  end: string,
  dimensions: ("query" | "page" | "date" | "country" | "device")[],
  opts: { rowLimit?: number; page?: string; query?: string } = {}
): Promise<GscRow[]> {
  const key = JSON.stringify([property, start, end, dimensions, opts]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 3600_000) return hit.rows;
  const filters = [
    ...(opts.page ? [{ dimension: "page", operator: "equals", expression: opts.page }] : []),
    ...(opts.query ? [{ dimension: "query", operator: "equals", expression: opts.query }] : []),
  ];
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
    method: "POST",
    headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
    body: JSON.stringify({
      startDate: start,
      endDate: end,
      dimensions,
      rowLimit: opts.rowLimit ?? 250,
      dataState: "all",
      ...(filters.length ? { dimensionFilterGroups: [{ filters }] } : {}),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json().catch(() => ({}))) as { rows?: GscRow[]; error?: { message?: string } };
  if (!res.ok) {
    const msg = data.error?.message ?? `HTTP ${res.status}`;
    const configuredVia = gscAuthMethod() === "oauth" ? "the connected Google account" : gscAccountEmail();
    throw new Error(res.status === 403 ? `No access to ${property} for ${configuredVia} (${msg})` : msg);
  }
  const rows = data.rows ?? [];
  if (cache.size > 200) cache.clear();
  cache.set(key, { at: Date.now(), rows });
  return rows;
}
