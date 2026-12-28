// Supabase Edge Function — create-calendar-event
// Cria um evento no Google Agenda para um novo agendamento.
// Deploy: supabase functions deploy create-calendar-event
// Secrets (Supabase Dashboard > Edge Functions > Secrets):
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN,
//   GOOGLE_CALENDAR_ID (geralmente "primary")
//
// Se as credenciais não estiverem configuradas, retorna
// { synced: false, configured: false } — o agendamento JÁ foi salvo
// no Supabase e nunca falha por causa do Google Agenda.

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const REQUIRED_SECRETS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"];

function missingSecrets(): string[] {
  return REQUIRED_SECRETS.filter((name) => !Deno.env.get(name));
}

async function getAccessToken(): Promise<{ token: string } | { error: string }> {
  const missing = missingSecrets();
  if (missing.length) return { error: `secrets faltando: ${missing.join(", ")}` };
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: Deno.env.get("GOOGLE_CLIENT_ID")!,
      client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET")!,
      refresh_token: Deno.env.get("GOOGLE_REFRESH_TOKEN")!,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    // invalid_grant aqui = refresh token revogado/expirado: gerar outro
    // autorizando de novo na conta dona da agenda (ver README, passo 7).
    const text = await res.text();
    return { error: `Google OAuth: ${res.status} ${text.slice(0, 200)}` };
  }
  const data = await res.json();
  return data.access_token ? { token: data.access_token } : { error: "Google OAuth sem access_token" };
}

// O Postgres devolve colunas `time` como "09:00:00"; o Google espera
// "09:00". Normaliza os dois formatos.
function hhmm(value: unknown): string {
  return String(value || "").slice(0, 5);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    if (body.ping) {
      const missing = missingSecrets();
      return new Response(JSON.stringify({ configured: missing.length === 0, missing }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const booking = body.booking;
    if (!booking || !booking.date || !booking.start_time) {
      return new Response(JSON.stringify({ synced: false, reason: "booking inválido" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const auth = await getAccessToken();
    if ("error" in auth) {
      return new Response(JSON.stringify({ synced: false, configured: missingSecrets().length === 0, reason: auth.error }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const calendarId = Deno.env.get("GOOGLE_CALENDAR_ID") || "primary";
    // America/Sao_Paulo — o estúdio está no Brasil (fuso do usuário).
    const start = `${booking.date}T${hhmm(booking.start_time)}:00-03:00`;
    const end = `${booking.date}T${hhmm(booking.end_time || booking.start_time)}:00-03:00`;
    const event = {
      summary: `${booking.service_name || "Agendamento"} — ${booking.client_name} (Sobrancelhas de Ouro)`,
      description: `Cliente: ${booking.client_name}\nWhatsApp: ${booking.client_whatsapp}\nServiço: ${booking.service_name}\nValor: R$ ${((booking.price_cents || 0) / 100).toFixed(2)}`,
      start: { dateTime: start, timeZone: "America/Sao_Paulo" },
      end: { dateTime: end, timeZone: "America/Sao_Paulo" },
      location: body.studio?.address || "",
    };
    const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`, {
      method: "POST",
      headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(event),
    });
    if (!res.ok) {
      const text = await res.text();
      return new Response(JSON.stringify({ synced: false, reason: `Google Calendar: ${res.status} ${text.slice(0, 200)}` }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const created = await res.json();
    return new Response(JSON.stringify({ synced: true, eventId: created.id }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ synced: false, reason: String(e?.message || e) }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
