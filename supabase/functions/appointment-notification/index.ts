import { escapeLikePattern } from "../_shared/staff-auth.ts";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { createClient } from "npm:@supabase/supabase-js@2";
import { z } from "npm:zod@3";
import {
  DEFAULT_LANG,
  TEMPLATES,
  createMessageTemplate,
  listApprovedTemplates,
  logMessage,
  sendTemplate,
  toE164,
  type WaTemplate,
} from "../_shared/whatsapp.ts";

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const eventSchema = z.object({
  appointmentId: z.string().uuid(),
  event: z.enum(["request", "confirmation", "rescheduled", "cancelled", "tentative", "expired", "alternatives", "reminder_24h", "reminder_2h"]).default("request"),
  reason: z.string().trim().max(300).optional(),
  previousDate: z.string().max(20).optional(),
  previousTime: z.string().max(40).optional(),
});

type EventName = z.infer<typeof eventSchema>["event"];
type Appointment = {
  id: string;
  patient_id: string | null;
  patient_name: string;
  patient_phone: string;
  appointment_date: string;
  appointment_time: string;
  treatment_type: string | null;
  status: string;
  source: string;
  created_at: string;
  updated_at: string;
};

const EVENT_CONFIG: Record<EventName, { template: string; names: string[] }> = {
  request: {
    template: TEMPLATES.appointmentRequest,
    names: ["name", "date", "time", "service"],
  },
  confirmation: {
    template: TEMPLATES.appointmentConfirmation,
    names: ["name", "date", "time", "service"],
  },
  rescheduled: {
    template: TEMPLATES.appointmentRescheduled,
    names: ["name", "old_date", "old_time", "new_date", "new_time", "service"],
  },
  cancelled: {
    template: TEMPLATES.appointmentCancelled,
    names: ["name", "date", "time", "reason"],
  },
  reminder_24h: {
    template: TEMPLATES.appointmentReminder,
    names: ["name", "date", "time"],
  },
  reminder_2h: { template: TEMPLATES.appointmentReminder2h, names: ["name", "date", "time"] },
  tentative: { template: TEMPLATES.appointmentTentative, names: ["name", "date", "time", "service"] },
  expired: { template: TEMPLATES.appointmentExpired, names: ["name", "date", "time"] },
  alternatives: { template: TEMPLATES.appointmentAlternatives, names: ["name", "date", "time"] },
};

const TEMPLATE_DEFINITIONS = [
  { name: TEMPLATES.appointmentRequest, category: "UTILITY" as const, language: DEFAULT_LANG, body: "Hi {{1}}, we received your appointment request for {{4}} on {{2}} at {{3}}. Tooth Haven will confirm it shortly.", examples: ["Karthik", "15 September 2026", "11:00 AM", "Dental consultation"] },
  { name: TEMPLATES.appointmentConfirmation, category: "UTILITY" as const, language: DEFAULT_LANG, body: "Hi {{1}}, your Tooth Haven appointment for {{4}} is confirmed for {{2}} at {{3}}. Reply here if you need help.", examples: ["Karthik", "15 September 2026", "11:00 AM", "Dental consultation"] },
  { name: TEMPLATES.appointmentRescheduled, category: "UTILITY" as const, language: DEFAULT_LANG, body: "Hi {{1}}, your {{6}} appointment has moved from {{2}} at {{3}} to {{4}} at {{5}}. Reply here if you need help.", examples: ["Karthik", "15 September 2026", "11:00 AM", "16 September 2026", "3:00 PM", "Dental consultation"] },
  { name: TEMPLATES.appointmentCancelled, category: "UTILITY" as const, language: DEFAULT_LANG, body: "Hi {{1}}, your Tooth Haven appointment on {{2}} at {{3}} was cancelled. Reason: {{4}}. Reply here to arrange another time.", examples: ["Karthik", "15 September 2026", "11:00 AM", "Requested by patient"] },
  { name: TEMPLATES.appointmentReminder2h, category: "UTILITY" as const, language: DEFAULT_LANG, body: "Hi {{1}}, a reminder that your confirmed Tooth Haven appointment is today, {{2}}, at {{3}}. Please arrive a few minutes early.", examples: ["Karthik", "15 September 2026", "11:00 AM"] },
  { name: TEMPLATES.appointmentTentative, category: "UTILITY" as const, language: DEFAULT_LANG, body: "Hi {{1}}, we have tentatively held {{2}} at {{3}} for your {{4}} appointment. This is awaiting clinic confirmation and will be held for up to 24 hours.", examples: ["Karthik", "15 September 2026", "11:00 AM", "Dental consultation"] },
  { name: TEMPLATES.appointmentExpired, category: "UTILITY" as const, language: DEFAULT_LANG, body: "Hi {{1}}, the tentative appointment held for {{2}} at {{3}} has expired without confirmation. Reply here and Tooth Haven will help arrange another time.", examples: ["Karthik", "15 September 2026", "11:00 AM"] },
  { name: TEMPLATES.appointmentAlternatives, category: "UTILITY" as const, language: DEFAULT_LANG, body: "Hi {{1}}, your requested time on {{2}} at {{3}} is no longer available. Please reply here and Tooth Haven will help you choose another available time.", examples: ["Karthik", "15 September 2026", "11:00 AM"] },
];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function clean(value: unknown, max = 200): string {
  return String(value ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, max);
}

function isServiceRequest(req: Request): boolean {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return Boolean(serviceKey && token && token === serviceKey);
}

async function isStaff(req: Request): Promise<boolean> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  const { data } = await admin.auth.getUser(token);
  const email = data.user?.email?.toLowerCase();
  if (!email) return false;
  const { data: staff } = await admin.from("admin_phones").select("id").ilike("email", escapeLikePattern(email.toLowerCase())).maybeSingle();
  return Boolean(staff);
}

function bodyParams(
  template: WaTemplate,
  configuredNames: string[],
  configuredValues: string[],
): { names?: string[]; values: string[] } {
  const body = Array.isArray(template.components)
    ? template.components.find((component: any) => component?.type === "BODY") as any
    : undefined;
  const examples = body?.example?.body_text_named_params;
  if (Array.isArray(examples) && examples.length > 0) {
    const names = examples
      .map((example: any) => typeof example?.param_name === "string" ? example.param_name : null)
      .filter((name: string | null): name is string => Boolean(name));
    if (names.length > 0) {
      return {
        names,
        values: names.map((name, index) => {
          const configuredIndex = configuredNames.indexOf(name);
          return configuredIndex >= 0 ? configuredValues[configuredIndex] : configuredValues[index] ?? "";
        }),
      };
    }
  }

  const text = typeof body?.text === "string" ? body.text : "";
  const positionalCount = new Set(
    Array.from(text.matchAll(/\{\{(\d+)\}\}/g), (match) => match[1]),
  ).size;
  if (
    positionalCount === 5
    && configuredNames.join(",") === "name,date,time,service"
  ) {
    return {
      values: [configuredValues[0], "Tooth Haven", "Dr. Karthik", configuredValues[1], configuredValues[2]],
    };
  }
  return {
    values: positionalCount > 0 ? configuredValues.slice(0, positionalCount) : configuredValues,
  };
}

function templateParameters(template: WaTemplate) {
  const body = Array.isArray(template.components)
    ? template.components.find((component: any) => component?.type === "BODY") as any
    : undefined;
  const named = Array.isArray(body?.example?.body_text_named_params)
    ? body.example.body_text_named_params
      .map((item: any) => typeof item?.param_name === "string" ? item.param_name : null)
      .filter((name: string | null): name is string => Boolean(name))
    : [];
  const positional = typeof body?.text === "string"
    ? new Set(Array.from(body.text.matchAll(/\{\{(\d+)\}\}/g), (match: RegExpMatchArray) => match[1])).size
    : 0;
  return {
    named,
    count: named.length || positional,
    text: typeof body?.text === "string" ? body.text : "",
    componentTypes: Array.isArray(template.components)
      ? template.components.map((component: any) => ({
        type: component?.type,
        format: component?.format,
        buttons: component?.type === "BUTTONS" ? component?.buttons : undefined,
      }))
      : [],
  };
}

function dynamicButtonParam(template: WaTemplate): string | undefined {
  if (!Array.isArray(template.components)) return undefined;
  const buttons = template.components.find((component: any) => component?.type === "BUTTONS") as any;
  const dynamicUrl = Array.isArray(buttons?.buttons)
    ? buttons.buttons.find((button: any) => button?.type === "URL" && /\{\{1\}\}/.test(button?.url ?? ""))
    : undefined;
  return dynamicUrl ? "appointment" : undefined;
}

function valuesFor(appt: Appointment, event: EventName, input: z.infer<typeof eventSchema>): string[] {
  const common = [
    clean(appt.patient_name, 80),
    clean(appt.appointment_date, 20),
    clean(appt.appointment_time || "To be confirmed", 40),
    clean(appt.treatment_type || "Dental consultation", 100),
  ];
  if (event === "request" || event === "confirmation") return common;
  if (event === "reminder_24h" || event === "reminder_2h" || event === "expired" || event === "alternatives") return common.slice(0, 3);
  if (event === "tentative") return common;
  if (event === "cancelled") return [...common.slice(0, 3), clean(input.reason || "Cancelled by the clinic", 300)];
  return [
    common[0],
    clean(input.previousDate || appt.appointment_date, 20),
    clean(input.previousTime || appt.appointment_time, 40),
    common[1],
    common[2],
    common[3],
  ];
}

function eventKey(appt: Appointment, event: EventName, input: z.infer<typeof eventSchema>): string {
  if (event === "rescheduled") return `rescheduled:${input.previousDate ?? ""}:${input.previousTime ?? ""}:${appt.appointment_date}:${appt.appointment_time}`;
  if (event === "reminder_24h") return `reminder:${appt.appointment_date}:${appt.appointment_time}:24h`;
  if (event === "reminder_2h") return `reminder:${appt.appointment_date}:${appt.appointment_time}:2h`;
  return event;
}

async function sendEvent(appt: Appointment, event: EventName, input: z.infer<typeof eventSchema>) {
  const config = EVENT_CONFIG[event];
  const key = eventKey(appt, event, input);
  const phone = toE164(appt.patient_phone);
  const { data: existing } = await admin
    .from("appointment_notifications")
    .select("id,status,wa_message_id")
    .eq("appointment_id", appt.id)
    .eq("event_key", key)
    .maybeSingle();
  if (existing && ["sent", "delivered", "read"].includes(existing.status)) {
    return { ok: true, duplicate: true, status: existing.status, messageId: existing.wa_message_id };
  }
  if (existing && existing.status !== "failed") return { ok: false, inProgress: true, status: existing.status };

  const templates = await listApprovedTemplates();
  const template = templates.find((item) => item.name === config.template && item.language === DEFAULT_LANG)
    ?? templates.find((item) => item.name === config.template);
  if (!template) {
    const error = `Meta template ${config.template} is not approved.`;
    await admin.from("appointment_notifications").upsert({
      appointment_id: appt.id,
      event_type: event,
      event_key: key,
      template_name: config.template,
      template_language: DEFAULT_LANG,
      phone,
      status: "failed",
      error,
      failed_at: new Date().toISOString(),
      metadata: input,
    }, { onConflict: "appointment_id,event_key" });
    return { ok: false, configurationRequired: true, error };
  }

  const claim = {
    appointment_id: appt.id,
    event_type: event,
    event_key: key,
    template_name: template.name,
    template_language: template.language,
    phone,
    status: "sending",
    error: null,
    metadata: input,
  };
  const { data: claimed, error: claimError } = existing
    ? await admin.from("appointment_notifications").update(claim).eq("id", existing.id).eq("status", "failed").select("id").maybeSingle()
    : await admin.from("appointment_notifications").insert(claim).select("id").single();
  if (claimError || !claimed) return { ok: false, inProgress: true, error: "Appointment notification is already being processed" };

  const configuredValues = valuesFor(appt, event, input);
  const params = bodyParams(template, config.names, configuredValues);
  const result = await sendTemplate({
    to: phone,
    name: template.name,
    language: template.language,
    bodyParams: params.values,
    bodyParamNames: params.names,
    buttonParam: dynamicButtonParam(template),
  });
  const now = new Date().toISOString();
  await admin.from("appointment_notifications").update(result.ok ? {
    status: "sent",
    wa_message_id: result.id ?? null,
    sent_at: now,
    failed_at: null,
    error: null,
  } : {
    status: "failed",
    error: result.error ?? "WhatsApp send failed",
    failed_at: now,
  }).eq("appointment_id", appt.id).eq("event_key", key);

  if (result.ok) {
    await logMessage(admin, {
      wa_message_id: result.id ?? null,
      direction: "outbound",
      phone,
      body: `[template] ${template.name} — ${params.values.join(" | ")}`,
      message_type: "template",
      template_name: template.name,
      patient_id: appt.patient_id,
    });
  }
  return { ...result, template: template.name };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const raw = await req.json().catch(() => ({}));
    if (raw?.action === "setup_templates") {
      if (!isServiceRequest(req) && !await isStaff(req)) return json({ error: "Forbidden" }, 403);
      const existing = await listApprovedTemplates(true);
      const existingByName = new Map(existing.map((template) => [template.name, template]));
      const results = [];
      for (const definition of TEMPLATE_DEFINITIONS) {
        const existingTemplate = existingByName.get(definition.name);
        if (existingTemplate) {
          results.push({
            name: definition.name,
            ok: true,
            existing: true,
            parameters: templateParameters(existingTemplate),
          });
          continue;
        }
        results.push({ name: definition.name, ...await createMessageTemplate(definition) });
      }
      return json({ ok: results.every((result) => result.ok), results });
    }
    // Every appointment event is sent only by the workflow (service key) or signed-in staff.
    if (!isServiceRequest(req) && !await isStaff(req)) return json({ error: "Only clinic staff can send appointment updates" }, 403);
    const parsed = eventSchema.safeParse(raw);
    if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
    const input = parsed.data;
    const { data: appt, error } = await admin
      .from("appointments")
      .select("id,patient_id,patient_name,patient_phone,appointment_date,appointment_time,treatment_type,status,source,created_at,updated_at")
      .eq("id", input.appointmentId)
      .maybeSingle();
    if (error || !appt) return json({ error: "Appointment not found" }, 404);

    if (input.event === "request") {
      const age = Date.now() - new Date(appt.created_at).getTime();
      if (appt.status !== "pending" || age > 10 * 60 * 1000) return json({ error: "Request notification is no longer available" }, 403);
    }

    if (input.event === "confirmation" && !["confirmed", "rescheduled"].includes(appt.status)) return json({ error: "Appointment is not confirmed" }, 409);
    if (input.event === "cancelled" && appt.status !== "cancelled") return json({ error: "Appointment is not cancelled" }, 409);
    if ((input.event === "reminder_24h" || input.event === "reminder_2h") && !["confirmed", "rescheduled"].includes(appt.status)) return json({ error: "Appointment is not confirmed" }, 409);

    const result = await sendEvent(appt as Appointment, input.event, input);
    return json(result, result.ok ? 200 : 502);
  } catch (error) {
    console.error("appointment-notification error:", error);
    return json({ error: error instanceof Error ? error.message : "Unexpected error" }, 500);
  }
});