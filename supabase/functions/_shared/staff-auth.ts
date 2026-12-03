// Staff check shared by edge functions: verifies the bearer token, then matches the
// verified email exactly (LIKE wildcards escaped) against the clinic staff list.
// deno-lint-ignore no-explicit-any
type Client = any;

export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function bearerToken(req: Request): string {
  return (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
}

/** Returns the verified staff email for the request, or null. */
export async function verifiedStaffEmail(admin: Client, req: Request): Promise<string | null> {
  const token = bearerToken(req);
  if (!token) return null;
  const { data } = await admin.auth.getUser(token);
  const email = data?.user?.email?.trim().toLowerCase();
  if (!email) return null;
  const { data: row } = await admin.from("admin_phones").select("id")
    .ilike("email", escapeLikePattern(email)).limit(1).maybeSingle();
  return row ? email : null;
}
