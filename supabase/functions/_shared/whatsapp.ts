// Shared WhatsApp Cloud API helper used by every Tooth Haven edge function.
// One place for phone normalisation, template vs free-text sending, error
// translation and logging into public.whatsapp_messages.

const GRAPH = "https://graph.facebook.com/v21.0";

const WA_TOKEN = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
const META_APP_SECRET = Deno.env.get("META_APP_SECRET");
const WA_PHONE_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
const WA_WABA_ID = Deno.env.get("WHATSAPP_BUSINESS_ACCOUNT_ID");
const COUNTRY_CODE = Deno.env.get("DEFAULT_COUNTRY_CODE") ?? "91";

export const TEMPLATES = {
  otp: Deno.env.get("WHATSAPP_TEMPLATE_OTP") ?? Deno.env.get("WHATSAPP_TEMPLATE_NAME") ?? "th_otp",
  appointmentRequest: Deno.env.get("WHATSAPP_TEMPLATE_APPOINTMENT_REQUEST") ?? "th_appointment_request",
  appointmentConfirmation: Deno.env.get("WHATSAPP_TEMPLATE_APPOINTMENT_CONFIRMATION") ?? "th_appointment_confirmation",
  appointmentRescheduled: Deno.env.get("WHATSAPP_TEMPLATE_APPOINTMENT_RESCHEDULED") ?? "th_appointment_rescheduled",
  appointmentCancelled: Deno.env.get("WHATSAPP_TEMPLATE_APPOINTMENT_CANCELLED") ?? "th_appointment_cancelled",
  appointmentReminder: Deno.env.get("WHATSAPP_TEMPLATE_APPOINTMENT") ?? "th_appointment_reminder",
  appointmentReminder2h: Deno.env.get("WHATSAPP_TEMPLATE_APPOINTMENT_2H") ?? "th_appointment_reminder_2h",
  appointmentTentative: Deno.env.get("WHATSAPP_TEMPLATE_APPOINTMENT_TENTATIVE") ?? "th_appointment_tentative",
  appointmentExpired: Deno.env.get("WHATSAPP_TEMPLATE_APPOINTMENT_EXPIRED") ?? "th_appointment_expired",
  appointmentAlternatives: Deno.env.get("WHATSAPP_TEMPLATE_APPOINTMENT_ALTERNATIVES") ?? "th_appointment_alternatives",
  paymentReceipt: Deno.env.get("WHATSAPP_TEMPLATE_PAYMENT") ?? "th_payment_receipt",
  recall: Deno.env.get("WHATSAPP_TEMPLATE_RECALL") ?? "th_recall_checkup",
};
export const DEFAULT_LANG = Deno.env.get("WHATSAPP_TEMPLATE_LANG") ?? "en";

export const isConfigured = () => Boolean(WA_TOKEN && WA_PHONE_ID);

async function appSecretProof(): Promise<string | null> {
  if (!WA_TOKEN || !META_APP_SECRET) return null;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(META_APP_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(WA_TOKEN));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function graphUrl(path: string): Promise<string> {
  const url = new URL(`${GRAPH}/${path}`);
  const proof = await appSecretProof();
  if (proof) url.searchParams.set("appsecret_proof", proof);
  return url.toString();
}

export type SendResult = {
  ok: boolean;
  id?: string;
  error?: string;
  code?: number;
  configurationRequired?: boolean;
};

export type WaTemplate = {
  id?: string;
  name: string;
  language: string;
  status: string;
  category?: string;
  components?: unknown[];
};

export type TemplateDefinition = {
  name: string;
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  language: string;
  body: string;
  examples: string[];
};

export function digitsOnly(phone: unknown): string {
  return String(phone ?? "").replace(/\D/g, "");
}

/** Last 10 digits — the canonical form stored in `patients.phone`. */
export function last10(phone: unknown): string {
  return digitsOnly(phone).slice(-10);
}

/** Full international number WhatsApp expects (no plus sign). */
export function toE164(phone: unknown): string {
  const d = digitsOnly(phone);
  if (d.length === 10) return `${COUNTRY_CODE}${d}`;
  return d;
}

export function friendlyError(data: any, status: number): { message: string; code?: number } {
  const err = data?.error;
  const code = err?.code as number | undefined;
  if (code === 133010) {
    return {
      code,
      message:
        "The WhatsApp sender number is not registered with Cloud API. Register the number in Meta WhatsApp Manager, then retry.",
    };
  }
  if (code === 132001) {
    return { code, message: "The WhatsApp template does not exist or is not approved in this language." };
  }
  if (code === 131047) {
    return { code, message: "The 24-hour reply window is closed for this patient. Use an approved template instead." };
  }
  return { code, message: err?.message ?? `HTTP ${status}` };
}

async function post(payload: Record<string, unknown>): Promise<SendResult> {
  if (!isConfigured()) return { ok: false, error: "WhatsApp is not configured.", configurationRequired: true };
  try {
    const res = await fetch(await graphUrl(`${WA_PHONE_ID}/messages`), {
      method: "POST",
      headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const { message, code } = friendlyError(data, res.status);
      console.error("WhatsApp send failed:", res.status, JSON.stringify(data));
      return { ok: false, error: message, code, configurationRequired: code === 132001 || code === 133010 };
    }
    return { ok: true, id: data?.messages?.[0]?.id };
  } catch (e) {
    const message = e instanceof Error ? e.message : "WhatsApp send failed";
    console.error("WhatsApp send exception:", message);
    return { ok: false, error: message };
  }
}

export async function createMessageTemplate(definition: TemplateDefinition): Promise<SendResult> {
  if (!WA_WABA_ID || !WA_TOKEN) {
    return { ok: false, error: "WhatsApp template management is not configured.", configurationRequired: true };
  }
  try {
    const res = await fetch(await graphUrl(`${WA_WABA_ID}/message_templates`), {
      method: "POST",
      headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: definition.name,
        category: definition.category,
        language: definition.language,
        components: [{
          type: "BODY",
          text: definition.body,
          ...(definition.examples.length ? { example: { body_text: [definition.examples] } } : {}),
        }],
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const { message, code } = friendlyError(data, res.status);
      return { ok: false, error: message, code };
    }
    templateCache = null;
    return { ok: true, id: data?.id };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Template creation failed" };
  }
}

/** Strict administration listing; callers must authorize the staff session first. */
export async function listManagedTemplates(): Promise<WaTemplate[]> {
  if (!WA_WABA_ID || !WA_TOKEN) throw new Error("WhatsApp template management is not configured.");
  const templates: WaTemplate[] = [];
  let after: string | undefined;
  do {
    const url = new URL(await graphUrl(`${WA_WABA_ID}/message_templates`));
    url.searchParams.set("fields", "id,name,status,language,category,components");
    url.searchParams.set("limit", "100");
    if (after) url.searchParams.set("after", after);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${WA_TOKEN}` } });
    const data = await res.json();
    if (!res.ok) throw new Error(friendlyError(data, res.status).message);
    templates.push(...(Array.isArray(data.data) ? data.data : []));
    after = data.paging?.next ? data.paging?.cursors?.after : undefined;
  } while (after);
  return templates;
}

export async function editMessageTemplate(id: string, components: unknown[]): Promise<SendResult> {
  if (!WA_TOKEN || !/^\d+$/.test(id)) return { ok: false, error: "Invalid template selection." };
  const res = await fetch(await graphUrl(id), {
    method: "POST", headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ components }),
  });
  const data = await res.json();
  if (!res.ok) return { ok: false, error: friendlyError(data, res.status).message };
  templateCache = null;
  return { ok: true, id };
}

export function sendText(to: string, body: string): Promise<SendResult> {
  return post({ messaging_product: "whatsapp", to: toE164(to), type: "text", text: { body } });
}

export function sendTemplate(opts: {
  to: string;
  name: string;
  language?: string;
  bodyParams?: string[];
  bodyParamNames?: string[];
  /** Dynamic URL button parameter. Authentication copy-code buttons need no send-time button component. */
  buttonParam?: string;
}): Promise<SendResult> {
  const components: Record<string, unknown>[] = [];
  if (opts.bodyParams?.length) {
    components.push({
      type: "body",
      parameters: opts.bodyParams.map((text, index) => ({
        type: "text",
        text,
        ...(opts.bodyParamNames?.[index] ? { parameter_name: opts.bodyParamNames[index] } : {}),
      })),
    });
  }
  if (opts.buttonParam) {
    components.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [{ type: "text", text: opts.buttonParam }],
    });
  }
  return post({
    messaging_product: "whatsapp",
    to: toE164(opts.to),
    type: "template",
    template: {
      name: opts.name,
      language: { code: opts.language ?? DEFAULT_LANG },
      ...(components.length ? { components } : {}),
    },
  });
}

let templateCache: { expiresAt: number; templates: WaTemplate[] } | null = null;

export async function listApprovedTemplates(force = false, includeUnapproved = false): Promise<WaTemplate[]> {
  if (!WA_WABA_ID || !WA_TOKEN) return [];
  if (!includeUnapproved && !force && templateCache && templateCache.expiresAt > Date.now()) return templateCache.templates;
  try {
    const url = new URL(await graphUrl(`${WA_WABA_ID}/message_templates`));
    url.searchParams.set("fields", "name,status,language,category,components");
    url.searchParams.set("limit", "200");
    const res = await fetch(url, { headers: { Authorization: `Bearer ${WA_TOKEN}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error("Unable to list WhatsApp templates:", res.status, JSON.stringify(data));
      return [];
    }
    const templates: WaTemplate[] = Array.isArray(data?.data)
      ? data.data.filter((t: WaTemplate) => includeUnapproved || t.status === "APPROVED")
      : [];
    if (!includeUnapproved) templateCache = { expiresAt: Date.now() + 5 * 60 * 1000, templates };
    return templates;
  } catch (e) {
    console.error("Unable to list WhatsApp templates:", e);
    return [];
  }
}

/** Sends the configured approved authentication template with the OTP in its body. */
export async function sendOtpTemplate(phone: string, code: string): Promise<SendResult> {
  if (!isConfigured()) {
    console.log("WhatsApp not configured; OTP suppressed");
    return { ok: false, error: "WhatsApp is not configured.", configurationRequired: true };
  }

  // Use only the configured template and an approved language for that exact
  // template. Never guess another template name or attach a URL button payload:
  // Meta renders the COPY_CODE button from the approved template definition.
  const approved = await listApprovedTemplates(true);
  const matching = approved.filter((template) =>
    template.name === TEMPLATES.otp && template.category === "AUTHENTICATION"
  );
  const template = matching.find((candidate) => candidate.language === DEFAULT_LANG) ?? matching[0];
  if (!template) {
    return {
      ok: false,
      code: 132001,
      configurationRequired: true,
      error: `WhatsApp OTP template "${TEMPLATES.otp}" is not listed as approved for language "${DEFAULT_LANG}". Check the template name, AUTHENTICATION category, and approved language in WhatsApp Manager.`,
    };
  }

  // COPY_CODE is defined in the approved template; send only the body variable.
  return sendTemplate({
    to: phone,
    name: template.name,
    language: template.language,
    bodyParams: [code],
  });
}

/** True when the patient messaged us within the last 24 hours (free-text allowed). */
export async function isWindowOpen(admin: any, phone: string): Promise<boolean> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count } = await admin
    .from("whatsapp_messages")
    .select("id", { count: "exact", head: true })
    .eq("direction", "inbound")
    .ilike("phone", `%${last10(phone)}`)
    .gte("created_at", since);
  return (count ?? 0) > 0;
}

/** True when the number belongs to a registered patient or has messaged the clinic before. */
export async function isKnownContact(admin: any, phone: string): Promise<boolean> {
  const digits = last10(phone);
  if (digits.length !== 10) return false;
  const { data: patient } = await admin.from("patients").select("id").ilike("phone", `%${digits}`).limit(1);
  if (patient?.length) return true;
  const { data: inbound } = await admin.from("whatsapp_messages").select("id")
    .eq("direction", "inbound").ilike("phone", `%${digits}`).limit(1);
  return Boolean(inbound?.length);
}

export async function findPatientId(admin: any, phone: string): Promise<string | null> {
  const { data } = await admin
    .from("patients")
    .select("id")
    .ilike("phone", `%${last10(phone)}`)
    .maybeSingle();
  return data?.id ?? null;
}

export async function logMessage(
  admin: any,
  row: {
    wa_message_id?: string | null;
    direction: "inbound" | "outbound";
    phone: string;
    body?: string | null;
    message_type?: string;
    template_name?: string | null;
    campaign_id?: string | null;
    ai_replied?: boolean;
    handled_by_staff?: boolean;
    patient_id?: string | null;
    profile_name?: string | null;
    raw?: unknown;
  },
) {
  const { error } = await admin.from("whatsapp_messages").insert({
    message_type: "text",
    ...row,
    phone: toE164(row.phone),
  });
  if (error) console.error("whatsapp_messages insert failed:", error.message);
}

export const DOCUMENT_TEMPLATE = Deno.env.get("WHATSAPP_TEMPLATE_DOCUMENT") ?? "th_patient_document_v1";

/** Free-form document message (only inside the 24-hour customer-service window). */
export function sendDocument(to: string, link: string, filename: string, caption: string): Promise<SendResult> {
  return post({ messaging_product: "whatsapp", to: toE164(to), type: "document", document: { link, filename, caption } });
}

/** Approved utility template with a DOCUMENT header; usable outside the 24-hour window. */
export function sendDocumentTemplate(to: string, link: string, filename: string, params: string[]): Promise<SendResult> {
  return post({
    messaging_product: "whatsapp",
    to: toE164(to),
    type: "template",
    template: {
      name: DOCUMENT_TEMPLATE,
      language: { code: "en" },
      components: [
        { type: "header", parameters: [{ type: "document", document: { link, filename } }] },
        { type: "body", parameters: params.map((text) => ({ type: "text", text })) },
      ],
    },
  });
}

/** Submits the document template to Meta, uploading the sample PDF Meta requires for review. */
export async function createDocumentTemplate(samplePdf: Uint8Array): Promise<SendResult> {
  if (!WA_WABA_ID || !WA_TOKEN) return { ok: false, error: "WhatsApp template management is not configured." };
  try {
    const debug = await fetch(`${GRAPH}/debug_token?input_token=${WA_TOKEN}&access_token=${WA_TOKEN}`).then((r) => r.json());
    const appId = debug?.data?.app_id;
    if (!appId) return { ok: false, error: "Could not identify the Meta app for the sample upload." };
    const session = await fetch(await graphUrl(`${appId}/uploads?file_length=${samplePdf.length}&file_type=application/pdf&file_name=sample.pdf`), {
      method: "POST", headers: { Authorization: `Bearer ${WA_TOKEN}` },
    }).then((r) => r.json());
    if (!session?.id) return { ok: false, error: "Meta sample upload could not start." };
    const uploaded = await fetch(`${GRAPH}/${session.id}`, {
      method: "POST", headers: { Authorization: `OAuth ${WA_TOKEN}`, file_offset: "0" }, body: new Blob([samplePdf as BlobPart], { type: "application/pdf" }),
    }).then((r) => r.json());
    if (!uploaded?.h) return { ok: false, error: "Meta sample upload failed." };
    const res = await fetch(await graphUrl(`${WA_WABA_ID}/message_templates`), {
      method: "POST",
      headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: DOCUMENT_TEMPLATE,
        category: "UTILITY",
        language: "en",
        components: [
          { type: "HEADER", format: "DOCUMENT", example: { header_handle: [uploaded.h] } },
          {
            type: "BODY",
            text: "Hello {{1}}, your {{2}} from Tooth Haven Advanced Dental Care is attached to this message. Please keep it safely for your records, and reply here if you have any questions.",
            example: { body_text: [["Priya", "invoice TH-0012"]] },
          },
        ],
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, ...friendlyError(data, res.status) };
    templateCache = null;
    return { ok: true, id: data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Template creation failed" };
  }
}
