import crypto from "crypto";

const GRAPH = "https://graph.facebook.com/v21.0";
const IG_GRAPH = "https://graph.instagram.com";

async function gql(path: string, token: string, opts: RequestInit = {}) {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${GRAPH}${path}${sep}access_token=${token}`, opts);
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error?.message ?? `Graph API error ${res.status}`);
  }
  return data;
}

async function igGql(path: string, token: string, opts: RequestInit = {}) {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${IG_GRAPH}${path}${sep}access_token=${token}`, opts);
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error?.message ?? `Instagram Graph API error ${res.status}`);
  }
  return data;
}

export async function getAccountInfo(token: string, igUserId: string) {
  return gql(`/${igUserId}?fields=id,username,name,followers_count,biography`, token) as Promise<{
    id: string;
    username: string;
    name: string;
    followers_count: number;
    biography?: string;
  }>;
}

// For new Instagram Login API tokens (IGAAPT... format) — uses graph.instagram.com/me
// user_id = real Instagram Business Account ID (used by webhooks)
// id = app-scoped IGSID (different from webhook entry.id)
export async function getAccountInfoFromNewToken(token: string) {
  const raw = await igGql(`/me?fields=id,username,name,followers_count,biography,user_id`, token) as {
    id: string;
    user_id?: string;
    username: string;
    name: string;
    followers_count: number;
    biography?: string;
  };
  return {
    id: raw.user_id ?? raw.id,
    username: raw.username,
    name: raw.name,
    followers_count: raw.followers_count,
    biography: raw.biography,
  };
}

// Send a DM to an Instagram-scoped user ID
export async function sendDM(token: string, igUserId: string, recipientId: string, message: string) {
  const api = token.startsWith("IGAAPT") ? igGql : gql;
  return api(`/${igUserId}/messages`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      recipient: { id: recipientId },
      message: { text: message },
      messaging_type: "RESPONSE",
    }),
  });
}

// Private reply linked to a comment (appears in DMs as a reply to that comment)
export async function sendPrivateReply(token: string, igUserId: string, commentId: string, message: string) {
  const api = token.startsWith("IGAAPT") ? igGql : gql;
  return api(`/${igUserId}/messages`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      recipient: { comment_id: commentId },
      message: { text: message },
    }),
  });
}

// Post a public reply on a comment thread
export async function replyToComment(token: string, commentId: string, message: string) {
  const api = token.startsWith("IGAAPT") ? igGql : gql;
  return api(`/${commentId}/replies`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
  });
}

// Subscribe the IG account to receive webhook events (comments + messages)
export async function subscribeAccountToWebhooks(token: string, igUserId: string) {
  const isNewToken = token.startsWith("IGAAPT");
  // Only fields Instagram actually offers for webhooks. An unknown field
  // (e.g. "follows") makes Meta reject the whole subscription.
  const fields = "comments,messages";
  if (isNewToken) {
    return igGql(`/${igUserId}/subscribed_apps?subscribed_fields=${fields}`, token, { method: "POST" });
  }
  return gql(`/${igUserId}/subscribed_apps?subscribed_fields=${fields}`, token, { method: "POST" });
}

// Look up a sender's username by their IGSID (for DM webhook events)
export async function getSenderUsername(token: string, igsid: string): Promise<string | undefined> {
  try {
    const data = await igGql(`/${igsid}?fields=username,name`, token) as { username?: string; name?: string };
    return data.username ?? data.name ?? undefined;
  } catch {
    return undefined;
  }
}

// Verify token and return account info — auto-detects new (IGAAPT) vs old (EAA) token format
export async function verifyAndFetchAccount(token: string, igUserId?: string) {
  if (token.startsWith("IGAAPT") || !igUserId) {
    return getAccountInfoFromNewToken(token);
  }
  return getAccountInfo(token, igUserId);
}

// Meta signs every webhook POST with the app secret (X-Hub-Signature-256).
export function verifyInstagramSignature(rawBody: string, appSecret: string, signatureHeader: string | null): boolean {
  if (!signatureHeader) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// Long-lived Instagram Login tokens last 60 days. Refreshing returns a new
// 60-day token; Meta only allows it once the token is at least 24h old.
export async function refreshLongLivedToken(token: string): Promise<string> {
  const data = await igGql(`/refresh_access_token?grant_type=ig_refresh_token`, token) as { access_token?: string };
  if (!data.access_token) throw new Error("Instagram token refresh returned no token");
  return data.access_token;
}
