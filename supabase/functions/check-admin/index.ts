import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { bearerToken } from "../_shared/staff-auth.ts";

// Reports whether the *signed-in caller* is clinic staff. Identifiers in the request
// body are ignored, so this endpoint cannot be used to probe other people's details.
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const last10 = (phone: string | null | undefined) => {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const token = bearerToken(req);
    if (!token) return json({ authorized: false }, 401);
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: auth, error: authError } = await supabase.auth.getUser(token);
    const user = auth?.user;
    if (authError || !user) return json({ authorized: false }, 401);

    const email = user.email && !user.email.endsWith("@toothhaven.internal") ? user.email.trim().toLowerCase() : null;
    const phone = last10((user.user_metadata as Record<string, unknown> | undefined)?.admin_phone as string) ?? last10(user.phone);
    if (!phone && !email) return json({ authorized: false });

    const { data, error } = await supabase.rpc("is_admin_identifier", { _phone: phone, _email: email });
    if (error) throw error;

    let linkedStaff = false;
    if (!data) {
      const { data: member } = await supabase.from("staff").select("user_id")
        .eq("user_id", user.id).eq("status", "active").maybeSingle();
      if (member?.user_id) {
        const { count } = await supabase.from("user_roles")
          .select("user_id", { count: "exact", head: true }).eq("user_id", user.id);
        linkedStaff = (count ?? 0) > 0;
      }
    }
    return json({ authorized: !!data || linkedStaff });
  } catch (error) {
    console.error("check-admin failed", error instanceof Error ? error.message : "unknown");
    return json({ authorized: false }, 500);
  }
});
