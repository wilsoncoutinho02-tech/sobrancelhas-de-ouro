// Supabase Edge Function — create-calendar-event
// Cria um evento no Google Agenda para um novo agendamento.
// Deploy: supabase functions deploy create-calendar-event
// Secrets (Supabase Dashboard > Edge Functions > Secrets):
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN,
//   GOOGLE_CALENDAR_ID (geralmente "primary")
//
// Payloads aceitos:
//   { ping: true }                          -> health-check (botão
//                                              "Verificar conexão" do painel):
//                                              confere os 4 secrets e testa a
//                                              troca do refresh token no Google
//                                              SEM criar evento.
//   { booking: {...}, studio: {...} }       -> cria o evento (painel/site).
//   { nome, data, hora, ... }               -> idem, formato achatado.
//
// Se as credenciais não estiverem configuradas, retorna
// { synced: false, configured: false } — o agendamento JÁ foi salvo
// no Supabase e nunca falha por causa do Google Agenda.

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };

// GOOGLE_CALENDAR_ID entra na conferência (são 4 secrets), mas a criação
// do evento cai para "primary" se ele faltar.
const REQUIRED_SECRETS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN", "GOOGLE_CALENDAR_ID"];
const OAUTH_SECRETS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"];

function missingSecrets(names: string[] = REQUIRED_SECRETS): string[] {
  return names.filter((name) => !Deno.env.get(name));
}

type AuthResult = { token: string } | { error: string; code?: string };

async function getAccessToken(): Promise<AuthResult> {
  const missing = missingSecrets(OAUTH_SECRETS);
  if (missing.length) return { error: `secrets faltando: ${missing.join(", ")}`, code: "missing_secrets" };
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
    // Erros típicos do Google:
    //   invalid_client = GOOGLE_CLIENT_SECRET não combina com o
    //     GOOGLE_CLIENT_ID (ex.: secret antigo no Supabase e novo na
    //     autorização) — atualizar o secret no Supabase.
    //   invalid_grant  = refresh token revogado/expirado — gerar outro
    //     autorizando de novo na conta dona da agenda (README, passo 7).
    const text = await res.text();
    let code = "";
    let description = "";
    try {
      const parsed = JSON.parse(text);
      code = String(parsed.error || "");
      description = String(parsed.error_description || "");
    } catch { /* corpo não-JSON: usa o texto cru abaixo */ }
    const detail = [code, description].filter(Boolean).join(" — ") || text.slice(0, 200);
    return { error: `Google OAuth ${res.status}: ${detail}`, code: code || `http_${res.status}` };
  }
  const data = await res.json();
  return data.access_token ? { token: data.access_token } : { error: "Google OAuth sem access_token", code: "no_access_token" };
}

// Health-check do botão "Verificar conexão": NÃO cria evento. Confere os
// 4 secrets e testa de verdade a troca do refresh token. Sempre HTTP 200
// com o status no corpo — assim o painel mostra o erro real em vez de
// traduzir qualquer falha para "não configurado".
async function healthCheck(): Promise<Response> {
  const missing = missingSecrets();
  if (missingSecrets(OAUTH_SECRETS).length) {
    return new Response(JSON.stringify({
      connected: false, configured: false, missing,
      error: "missing_secrets",
      reason: `Faltam secrets no Supabase: ${missing.join(", ")}`,
    }), { headers: jsonHeaders });
  }
  const auth = await getAccessToken();
  if ("error" in auth) {
    return new Response(JSON.stringify({
      connected: false, configured: missing.length === 0, missing,
      error: auth.code || "oauth_error", reason: auth.error,
    }), { headers: jsonHeaders });
  }
  // Token trocou: tenta identificar a agenda (primary = e-mail da conta).
  // O escopo calendar.events pode não liberar essa leitura; se falhar,
  // a conexão continua válida, só sem o nome da conta.
  const calendarId = Deno.env.get("GOOGLE_CALENDAR_ID") || "primary";
  let account = "";
  try {
    const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    if (res.ok) {
      const cal = await res.json();
      account = String(cal.id || "");
    }
  } catch { /* identificação é opcional */ }
  return new Response(JSON.stringify({
    connected: true, configured: true, missing,
    calendar_id: calendarId, account,
  }), { headers: jsonHeaders });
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
    // Verificação de conexão ANTES de qualquer validação de evento:
    // ping explícito ou payload sem campos de evento = health-check.
    const hasEventFields = !!(body.booking || body.nome || body.data || body.hora);
    if (body.ping || body.health || body.verify || !hasEventFields) {
      return await healthCheck();
    }
    // Aceita { booking: {...} } (site/painel) e o formato achatado
    // { nome, data, hora, servico, whatsapp, valor }.
    const booking = body.booking || {
      client_name: body.nome,
      client_whatsapp: body.whatsapp || body.telefone || "",
      service_name: body.servico || body.procedimento || "Agendamento",
      price_cents: body.price_cents ?? (body.valor != null ? Math.round(Number(body.valor) * 100) : 0),
      date: body.data,
      start_time: body.hora,
      end_time: body.hora_fim || body.hora,
    };
    if (!booking.date || !booking.start_time) {
      return new Response(JSON.stringify({ synced: false, reason: "booking inválido: data e hora são obrigatórias" }), { status: 400, headers: jsonHeaders });
    }
    const auth = await getAccessToken();
    if ("error" in auth) {
      return new Response(JSON.stringify({ synced: false, configured: missingSecrets(OAUTH_SECRETS).length === 0, error: auth.code, reason: auth.error }), { headers: jsonHeaders });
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
      location: body.studio?.address || body.endereco || "",
    };
    const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`, {
      method: "POST",
      headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(event),
    });
    if (!res.ok) {
      const text = await res.text();
      return new Response(JSON.stringify({ synced: false, reason: `Google Calendar: ${res.status} ${text.slice(0, 200)}` }), { headers: jsonHeaders });
    }
    const created = await res.json();
    return new Response(JSON.stringify({ synced: true, eventId: created.id }), { headers: jsonHeaders });
  } catch (e) {
    return new Response(JSON.stringify({ synced: false, reason: String(e?.message || e) }), { status: 500, headers: jsonHeaders });
  }
});
