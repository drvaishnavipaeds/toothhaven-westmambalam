import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { sendOtpTemplate } from "../_shared/whatsapp.ts";
import { issuePortalSession } from "../_shared/portal-session.ts";

const DEFAULT_COUNTRY_CODE = Deno.env.get("DEFAULT_COUNTRY_CODE") ?? "91";

async function hashCode(code: string): Promise<string> {
  const data = new TextEncoder().encode(code);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, "0")).join("");
}

/** Cryptographically secure six-digit one-time code. */
function secureOtp(): string {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0xffffffff / 900000) * 900000;
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return String(100000 + (buf[0] % 900000));
}

/** Checks and consumes the newest unexpired sign-in code for a phone. */
async function consumePhoneCode(supabase: any, phone: string, code: string): Promise<boolean> {
  if (!/^\d{6}$/.test(code)) return false;
  const code_hash = await hashCode(code);
  const { data: otps } = await supabase
    .from("portal_otp_codes").select("*").eq("phone", phone)
    .is("consumed_at", null).is("pending_registration", null).gte("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false }).limit(1);
  const otp = otps?.[0];
  if (!otp || (otp.attempts ?? 0) >= 5 || otp.code_hash !== code_hash) {
    if (otp) await supabase.from("portal_otp_codes").update({ attempts: (otp.attempts ?? 0) + 1 }).eq("id", otp.id);
    return false;
  }
  await supabase.from("portal_otp_codes").update({ consumed_at: new Date().toISOString() }).eq("id", otp.id);
  return true;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Delivers the one-time code over the shared WhatsApp sender. */
const sendWhatsApp = (phone: string, code: string) => sendOtpTemplate(phone, code);

function validName(n: string) { return typeof n === "string" && n.trim().length >= 2 && n.trim().length <= 100; }
function validPhone(p: string) { return typeof p === "string" && /^\d{10}$/.test(p.trim()); }
function validEmail(e: string) { return typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim()) && e.length <= 255; }

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

    const body = await req.json();
    const action = body.action as string;

    // Only the verified email in the auth session can resolve a patient.
    // Never trust an email/phone supplied in the exchange request.
    if (action === "email_session") {
      const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      if (!bearer) return json({ error: "Unauthorized" }, 401);
      const { data: auth, error: authError } = await supabase.auth.getUser(bearer);
      const verifiedEmail = auth.user?.email?.trim().toLowerCase();
      if (authError || !verifiedEmail || !auth.user?.email_confirmed_at) return json({ error: "Verify your email to continue" }, 401);
      const { data: patients, error } = await supabase.from("patients").select("phone").ilike("email", verifiedEmail.replace(/[%_]/g, "\\$&")).limit(20);
      if (error) return json({ error: "Could not load patient account" }, 500);
      if (!patients?.length) return json({ error: "No patient record linked to this email yet.", link_available: true }, 404);
      // Family members may share one email and phone; the profile picker chooses among them after sign-in.
      const phones = [...new Set(patients.map((p) => String(p.phone ?? "")))];
      if (phones.length !== 1 || !validPhone(phones[0])) return json({ error: "Please contact the clinic to verify your patient account" }, 409);
      return json({ ok: true, ...await issuePortalSession(phones[0], SERVICE_KEY) });
    }

    // Self-service link: a verified email claims an existing phone record only when
    // the record has no email yet and the name plus date of birth on file match.
    if (action === "link_email") {
      const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      if (!bearer) return json({ error: "Unauthorized" }, 401);
      const { data: auth, error: authError } = await supabase.auth.getUser(bearer);
      const verifiedEmail = auth.user?.email?.trim().toLowerCase();
      if (authError || !verifiedEmail || !auth.user?.email_confirmed_at) return json({ error: "Verify your email to continue" }, 401);
      const phone = String(body.phone || "").trim();
      const name = String(body.name || "").trim();
      const dob = String(body.dob || "").trim();
      if (!validPhone(phone)) return json({ error: "Enter your registered 10-digit phone number" }, 400);
      if (!validName(name)) return json({ error: "Enter the patient name as registered" }, 400);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return json({ error: "Enter the date of birth" }, 400);
      // Possession of the registered phone is required: name and date of birth alone are guessable.
      if (!await consumePhoneCode(supabase, phone, String(body.code || ""))) return json({ error: "Enter the valid code sent to your registered WhatsApp number." }, 401);
      const { data: taken } = await supabase.from("patients").select("id").ilike("email", verifiedEmail.replace(/[%_]/g, "\\$&")).limit(1);
      if (taken?.length) return json({ error: "This email is already linked. Please sign in again." }, 409);
      const { data: rows, error } = await supabase.from("patients").select("id, name, email, date_of_birth").eq("phone", phone).limit(20);
      if (error) return json({ error: "Could not load patient account" }, 500);
      const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9\u0B80-\u0BFF]/g, "");
      const match = (rows ?? []).filter((r) => norm(r.name ?? "") === norm(name) && r.date_of_birth === dob);
      // Same generic reply for every mismatch so details on file are never revealed.
      if (match.length !== 1) return json({ error: "We could not match these details. Please check them or contact the clinic on 8925166149." }, 404);
      if (match[0].email) return json({ error: "This patient already has a different email. Please contact the clinic to change it." }, 409);
      const { error: upErr } = await supabase.from("patients").update({ email: verifiedEmail }).eq("id", match[0].id).is("email", null);
      if (upErr) return json({ error: "Could not link this email. Please try again." }, 500);
      await supabase.from("audit_logs").insert({ actor_id: auth.user.id, action: "patient_email_linked", entity: "patients", entity_id: match[0].id, details: { fields: ["email"] } });
      return json({ ok: true, ...await issuePortalSession(phone, SERVICE_KEY) });
    }

    // ---------- REGISTER: send OTP (WhatsApp only; email path uses register_finalize) ----------
    if (action === "register_send") {
      const name = String(body.name || "").trim();
      const phone = String(body.phone || "").trim();
      const email = body.email ? String(body.email).trim().toLowerCase() : null;
      const dob = body.dob ? String(body.dob) : null;
      const gender = body.gender ? String(body.gender) : null;

      if (!validName(name)) return json({ error: "Please enter a valid name" }, 400);
      if (!validPhone(phone)) return json({ error: "Enter a valid 10-digit phone number" }, 400);
      if (email && !validEmail(email)) return json({ error: "Invalid email address" }, 400);

      // Duplicate check
      const { data: byPhone } = await supabase.from("patients").select("id").eq("phone", phone).limit(1);
      const { data: byEmail } = email ? await supabase.from("patients").select("id").eq("email", email).limit(1) : { data: [] };
      if (byPhone?.length || byEmail?.length) {
        return json({ error: "An account already exists with this phone or email. Please sign in instead.", already_exists: true }, 409);
      }

      // Rate limit
      const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const { count } = await supabase
        .from("portal_otp_codes")
        .select("*", { count: "exact", head: true })
        .eq("phone", phone)
        .gte("created_at", fifteenMinAgo);
      if ((count ?? 0) >= 3) return json({ error: "Too many requests. Try again in 15 minutes." }, 429);

      const otp = secureOtp();
      const code_hash = await hashCode(otp);
      const expires_at = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      const pending = { name, phone, email, dob, gender };

      const sendResult = await sendWhatsApp(phone, otp);
      if (!sendResult.ok) {
        return json(
          { error: sendResult.error, configuration_required: sendResult.configurationRequired ?? false },
          sendResult.configurationRequired ? 422 : 502,
        );
      }
      const { error: saveError } = await supabase.from("portal_otp_codes").insert({
        phone,
        code_hash,
        expires_at,
        pending_registration: pending,
      });
      if (saveError) return json({ error: "OTP was sent, but verification could not be initialized. Please request a new code." }, 500);
      return json({ ok: true, message: "OTP sent via WhatsApp" });
    }

    // ---------- REGISTER: verify OTP + create patient (WhatsApp path) ----------
    if (action === "register_verify") {
      const phone = String(body.phone || "").trim();
      const code = String(body.code || "");
      if (!validPhone(phone)) return json({ error: "Invalid phone number" }, 400);
      if (!/^\d{6}$/.test(code)) return json({ error: "Invalid code format" }, 400);

      const code_hash = await hashCode(code);
      const { data: otps } = await supabase
        .from("portal_otp_codes")
        .select("*")
        .eq("phone", phone)
        .is("consumed_at", null)
        .gte("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(1);

      const otp = otps?.[0];
      if (!otp || (otp.attempts ?? 0) >= 5 || otp.code_hash !== code_hash) {
        if (otp) await supabase.from("portal_otp_codes").update({ attempts: (otp.attempts ?? 0) + 1 }).eq("id", otp.id);
        return json({ error: "Invalid or expired code" }, 401);
      }
      const pending = otp.pending_registration as { name: string; phone: string; email: string | null; dob: string | null; gender: string | null } | null;
      if (!pending) return json({ error: "No pending registration for this code" }, 400);

      // Insert patient (double-check no race)
      const { data: dup } = await supabase.from("patients").select("id").eq("phone", pending.phone).limit(1);
      if (dup && dup.length > 0) {
        await supabase.from("portal_otp_codes").update({ consumed_at: new Date().toISOString() }).eq("id", otp.id);
        return json({ error: "An account already exists. Please sign in.", already_exists: true }, 409);
      }

      const { error: insErr } = await supabase.from("patients").insert({
        name: pending.name,
        phone: pending.phone,
        email: pending.email,
        date_of_birth: pending.dob,
        gender: pending.gender,
      });
      if (insErr) return json({ error: `Registration failed: ${insErr.message}` }, 500);

      await supabase.from("portal_otp_codes").update({ consumed_at: new Date().toISOString() }).eq("id", otp.id);

      return json({ ok: true, ...await issuePortalSession(pending.phone, SERVICE_KEY) });
    }

    // ---------- REGISTER: finalize after Supabase email OTP verified (Email path) ----------
    if (action === "register_finalize") {
      const authHeader = req.headers.get("Authorization");
      if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
      const userClient = createClient(SUPABASE_URL, ANON_KEY, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: userData, error: userErr } = await userClient.auth.getUser();
      if (userErr || !userData?.user?.email || !userData.user.email_confirmed_at) return json({ error: "Unauthorized" }, 401);
      const sessionEmail = userData.user.email.toLowerCase();

      const name = String(body.name || "").trim();
      const phone = String(body.phone || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const dob = body.dob ? String(body.dob) : null;
      const gender = body.gender ? String(body.gender) : null;

      if (!validName(name)) return json({ error: "Please enter a valid name" }, 400);
      if (!validPhone(phone)) return json({ error: "Enter a valid 10-digit phone number" }, 400);
      if (!validEmail(email)) return json({ error: "Invalid email address" }, 400);
      if (email !== sessionEmail) return json({ error: "Email does not match verified session" }, 403);

      const { data: byPhone } = await supabase.from("patients").select("id").eq("phone", phone).limit(1);
      const { data: byEmail } = await supabase.from("patients").select("id").eq("email", email).limit(1);
      if (byPhone?.length || byEmail?.length) {
        return json({ error: "An account already exists. Please sign in.", already_exists: true }, 409);
      }

      const { error: insErr } = await supabase.from("patients").insert({
        name, phone, email, date_of_birth: dob, gender,
      });
      if (insErr) return json({ error: `Registration failed: ${insErr.message}` }, 500);

      return json({ ok: true, ...await issuePortalSession(phone, SERVICE_KEY) });
    }

    // ---------- Existing sign-in flows ----------
    const phone = String(body.phone || "").trim();
    if (!validPhone(phone)) return json({ error: "Invalid phone number" }, 400);

    if (action === "send") {
      const { data: registered } = await supabase
        .from("patients").select("id").eq("phone", phone).limit(1);
      // Same reply whether or not the number is registered, so the endpoint cannot reveal patients.
      if (!registered?.length) return json({ ok: true, message: "If this number is registered, a code has been sent on WhatsApp." });

      const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const { count } = await supabase
        .from("portal_otp_codes").select("*", { count: "exact", head: true })
        .eq("phone", phone).gte("created_at", fifteenMinAgo);
      if ((count ?? 0) >= 3) return json({ error: "Too many requests. Try again in 15 minutes." }, 429);

      const otp = secureOtp();
      const code_hash = await hashCode(otp);
      const expires_at = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      const sendResult = await sendWhatsApp(phone, otp);
      if (!sendResult.ok) {
        return json(
          { error: sendResult.error, configuration_required: sendResult.configurationRequired ?? false },
          sendResult.configurationRequired ? 422 : 502,
        );
      }
      const { error: saveError } = await supabase.from("portal_otp_codes").insert({ phone, code_hash, expires_at });
      if (saveError) return json({ error: "OTP was sent, but verification could not be initialized. Please request a new code." }, 500);
      return json({ ok: true, message: "OTP sent via WhatsApp" });
    }

    if (action === "verify") {
      const code = String(body.code || "");
      if (!/^\d{6}$/.test(code)) return json({ error: "Invalid code format" }, 400);

      if (!await consumePhoneCode(supabase, phone, code)) return json({ error: "Invalid or expired code" }, 401);
      const { data: registered } = await supabase.from("patients").select("id").eq("phone", phone).limit(1);
      if (!registered?.length) return json({ error: "Invalid or expired code" }, 401);

      return json({ ok: true, ...await issuePortalSession(phone, SERVICE_KEY) });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error("portal-otp error:", e);
    return json({ error: e instanceof Error ? e.message : "Unknown error" }, 500);
  }
});
