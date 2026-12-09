/**
 * Spam guard shared by the public, browser-called intake endpoints
 * (/api/forms/submit, /api/chat/start). Their publicKey is visible in every
 * storefront page, so on its own it stops nobody.
 *
 * FORMS_PROTECTED_BRANDS: comma separated brand slugs or ids (e.g.
 * "evlv,evlv-au,evlv-uk,warrior"). Unlisted brands (e.g. WordPress sites
 * using the connector plugin) behave exactly as before.
 * TURNSTILE_SECRET_KEY: the same Cloudflare Turnstile widget secret the
 * storefronts use, so the CRM can check tokens the browser sends directly.
 */
export function protectedBrands(): Set<string> {
  return new Set(
    (process.env.FORMS_PROTECTED_BRANDS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isProtectedBrand(brand: { slug: string; id: string }): boolean {
  const guarded = protectedBrands();
  return guarded.has(brand.slug.toLowerCase()) || guarded.has(brand.id.toLowerCase());
}

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * true when the token is valid, or when Turnstile isn't configured on the CRM
 * yet, or Cloudflare is unreachable (don't lose a real visitor over an outage).
 */
export async function verifyTurnstileToken(token: unknown, remoteIp?: string | null): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (typeof token !== "string" || !token || token.length > 2048) return false;
  const form = new URLSearchParams({ secret, response: token });
  if (remoteIp) form.set("remoteip", remoteIp);
  try {
    const res = await fetch(SITEVERIFY_URL, {
      method: "POST",
      body: form,
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const data = (await res.json().catch(() => ({}))) as { success?: boolean; "error-codes"?: string[] };
    if (!data.success) console.warn("[turnstile] rejected", data["error-codes"]);
    return Boolean(data.success);
  } catch (error) {
    console.error("[turnstile] siteverify failed", error);
    return true;
  }
}

export function requestIp(req: Request): string | null {
  const fwd = req.headers.get("x-forwarded-for");
  return fwd ? fwd.split(",")[0].trim() || null : req.headers.get("x-real-ip");
}
