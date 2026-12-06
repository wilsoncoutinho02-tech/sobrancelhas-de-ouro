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

async function getAccessToken(): Promise<string | null> {
  const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
  const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");
  const refreshToken = Deno.env.get("GOOGLE_REFRESH_TOKEN");
  if (!clientId || !clientSecret || !refreshToken) return null;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data.access_token ?? null;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    if (body.ping) {
      const configured = !!(Deno.env.get("GOOGLE_CLIENT_ID") && Deno.env.get("GOOGLE_REFRESH_TOKEN"));
      return new Response(JSON.stringify({ configured }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const booking = body.booking;
    if (!booking || !booking.date || !booking.start_time) {
      return new Response(JSON.stringify({ synced: false, reason: "booking inválido" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const token = await getAccessToken();
    if (!token) {
      return new Response(JSON.stringify({ synced: false, configured: false, reason: "Google Calendar não configurado" }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const calendarId = Deno.env.get("GOOGLE_CALENDAR_ID") || "primary";
    // America/Sao_Paulo — o estúdio está no Brasil (fuso do usuário).
    const start = `${booking.date}T${booking.start_time}:00-03:00`;
    const end = `${booking.date}T${booking.end_time}:00-03:00`;
    const event = {
      summary: `${booking.service_name || "Agendamento"} — ${booking.client_name} (Sobrancelhas de Ouro)`,
      description: `Cliente: ${booking.client_name}\nWhatsApp: ${booking.client_whatsapp}\nServiço: ${booking.service_name}\nValor: R$ ${((booking.price_cents || 0) / 100).toFixed(2)}`,
      start: { dateTime: start, timeZone: "America/Sao_Paulo" },
      end: { dateTime: end, timeZone: "America/Sao_Paulo" },
      location: body.studio?.address || "",
    };
    const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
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
