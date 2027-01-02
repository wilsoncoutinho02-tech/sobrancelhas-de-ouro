// Sobrancelhas de Ouro — agendamento público + ADM separado (adm.html) — Supabase
// Frontend estático. Nenhuma chave real aqui: use config.js (ver README).
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const cfg = window.SUPABASE_CONFIG || {};
const SUPABASE_URL = cfg.url || "";
const SUPABASE_ANON_KEY = cfg.anonKey || "";
const isConfigured = SUPABASE_URL.startsWith("https://") && SUPABASE_ANON_KEY && !SUPABASE_ANON_KEY.includes("SUA-");
const supabase = isConfigured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const $ = (id) => document.getElementById(id);
const WEEKDAYS = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const STATUS_LABEL = { pending: "Pendente", confirmed: "Confirmado", cancelled: "Cancelado", completed: "Concluído" };

let settings = { studio_name: "Sobrancelhas de Ouro", welcome_headline: "O estúdio número 1 em design de sobrancelhas", tagline: "O ouro está nos detalhes", whatsapp: "", address: "", instagram: "", pix_key: "", signal_percent: 0, hero_image_url: null, calendar_connected: false, calendar_account_email: "" };
let services = [];
let workingHours = [];
let blockedDays = [];
let benefits = [];
let bookingsCache = [];
let googleBusyCache = []; // intervalos ocupados Google Agenda (sem detalhes)
let googleBusyKey = ""; let googleBusyAt = 0;

let selectedService = null;
let selectedDate = null; // Date (meio-dia local)
let selectedTime = null; // "HH:MM"
let calCursor = new Date(); calCursor.setDate(1);
let lastBooking = null;
let currentView = "list";
let adminVisible = null;

// ---------- helpers ----------
const onlyDigits = (s) => (s || "").replace(/\D/g, "");
const fmtBRL = (cents) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fmtDateBR = (d) => d.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
const toISODate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const timeToMin = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };
const minToTime = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const waLink = (number, text) => { const d = onlyDigits(number); const full = d.length === 10 || d.length === 11 ? "55" + d : d; return `https://wa.me/${full}?text=${encodeURIComponent(text)}`; };
const fmtBookingDate = (iso) => { const d = new Date(`${iso}T12:00:00`); return isNaN(d) ? String(iso) : fmtDateBR(d); };
const WEEKDAYS_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const WEEKDAYS_FULL = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const MONTHS_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
// "terça, 8 dez · 10:00"
const fmtWhen = (date, time) => `${WEEKDAYS_FULL[date.getDay()]}, ${date.getDate()} ${MONTHS_SHORT[date.getMonth()]} · ${time}`;
// Almoço válido: os dois horários existem, início < fim e o intervalo cabe
// entre abertura e fechamento. Ausente/inválido (inclusive antes da
// migração que cria as colunas) = sem almoço, comportamento de antes.
function validLunch(wh) {
  if (!wh || wh.closed || !wh.open_time || !wh.close_time || !wh.lunch_start_time || !wh.lunch_end_time) return null;
  const open = timeToMin(wh.open_time), close = timeToMin(wh.close_time);
  const start = timeToMin(wh.lunch_start_time), end = timeToMin(wh.lunch_end_time);
  if (![open, close, start, end].every(Number.isFinite)) return null;
  if (!(open <= start && start < end && end <= close)) return null;
  return { start, end };
}
// Toast escuro no rodapé (validação, um erro por vez, como no referência).
let toastTimer = null;
function showToast(msg, ms = 3200) {
  const t = $("toast");
  if (!t) return;
  t.textContent = msg;
  show(t, true);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => show(t, false), ms);
}
// Nenhum formulário da página pode navegar com submit nativo — nem mesmo
// antes de o JS terminar de ligar os handlers (página ainda carregando) ou
// se um handler falhar antes do preventDefault. Os handlers específicos
// continuam rodando normalmente; só o comportamento padrão é bloqueado.
document.addEventListener("submit", (e) => { e.preventDefault(); }, true);
// "Bairro · Cidade" a partir do endereço cadastrado (ex.: "Rua X, 200 — Canaã — Sete Lagoas, MG").
function locationBadgeText() {
  const a = (settings.address || "").trim();
  if (!a) return "";
  const parts = a.split(/—|–/).map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 3) return `${parts[1]} · ${parts[2].split(",")[0].trim()}`;
  if (parts.length === 2) return `${parts[0]} · ${parts[1].split(",")[0].trim()}`;
  const cs = a.split(",").map((s) => s.trim()).filter(Boolean);
  if (cs.length >= 2) return `${cs[cs.length - 2]} · ${cs[cs.length - 1]}`;
  return a;
}
// Mensagem de confirmação para a cliente: serviço, data, horário, endereço e valores.
function clientConfirmMessage(b) {
  const lines = [
    `Olá ${b.client_name}! Seu agendamento no ${settings.studio_name || "Sobrancelhas de Ouro"} está confirmado!`,
    ``,
    `${b.service_name}`,
    `${fmtBookingDate(b.date)} às ${String(b.start_time).slice(0, 5)}`,
    `Total: ${fmtBRL(b.price_cents)}${b.signal_cents ? ` — sinal via Pix: ${fmtBRL(b.signal_cents)} (restante no dia)` : ""}`,
  ];
  if (settings.address) lines.push(`Endereço: ${settings.address}`);
  lines.push(``, `Qualquer dúvida, é só falar com a gente!`);
  return lines.join("\n");
}

// ---------- Pix: BR Code (copia e cola) + QR Code ----------
const pixEmv = (id, value) => id + String(value.length).padStart(2, "0") + value;
function pixCrc16(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) { crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1); crc &= 0xffff; }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
function buildPixPayload({ key, name, amountCents, txid }) {
  const gui = pixEmv("00", "br.gov.bcb.pix") + pixEmv("01", key);
  let p = "";
  p += pixEmv("00", "01");
  p += pixEmv("26", gui);
  p += pixEmv("52", "0000");
  p += pixEmv("53", "986");
  if (amountCents > 0) p += pixEmv("54", (amountCents / 100).toFixed(2));
  p += pixEmv("58", "BR");
  p += pixEmv("59", String(name || "Sobrancelhas de Ouro").slice(0, 25));
  p += pixEmv("60", "BRASIL");
  p += pixEmv("62", pixEmv("05", String(txid || "SOBRANCELHAS").slice(0, 25)));
  p += "6304";
  p += pixCrc16(p);
  return p;
}
function renderPixQr(payload) {
  const box = $("done-pix");
  if (!box) return;
  $("done-pix-code").textContent = payload;
  const img = $("done-pix-qr");
  try {
    if (window.qrcode) {
      const qr = window.qrcode(0, "M");
      qr.addData(payload);
      qr.make();
      img.src = qr.createDataURL(6, 0);
      show(box, true);
      return;
    }
  } catch (e) { /* cai para o fallback abaixo */ }
  img.src = "https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=" + encodeURIComponent(payload);
  show(box, true);
}
function escapeHtml(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function show(el, on) { if (el) el.hidden = !on; }

// ADM vive em adm.html (página/PWA separados); login Google + allowlist.
// Para exigir login, ative o Supabase Auth e descomente a checagem abaixo.
// async function isAdminAuthenticated() {
//   if (!supabase) return false;
//   const { data } = await supabase.auth.getSession();
//   return !!data.session;
// }

// ---------- carregamento ----------
async function loadAll() {
  if (!supabase) return;
  const [s, svc, wh, bd, ben] = await Promise.all([
    supabase.from("settings").select("id,studio_name,welcome_headline,tagline,whatsapp,address,instagram,pix_key,signal_percent,hero_image_url,calendar_connected").eq("id", 1).maybeSingle(),
    supabase.from("services").select("*").eq("active", true).order("sort_order").order("name"),
    supabase.from("working_hours").select("*").order("weekday"),
    supabase.from("blocked_days").select("id,date").order("date"),
    supabase.from("benefits").select("*").eq("active", true).order("sort_order").order("title"),
  ]);
  const loadError = [s, svc, wh, bd, ben].find((r) => r.error);
  if (loadError) showToast("Falha ao carregar dados do estúdio. Confira a conexão e recarregue.", 6000);
  if (s.data) settings = { ...settings, ...s.data };
  if (svc.data) services = svc.data;
  if (wh.data) workingHours = wh.data;
  if (bd.data) blockedDays = bd.data;
  if (ben.data) benefits = ben.data;
}

async function loadBookingsForMonth(year, month) {
  if (!supabase) return [];
  const start = `${year}-${String(month + 1).padStart(2, "0")}-01`;
  const endDate = new Date(year, month + 1, 0);
  const end = toISODate(endDate);
  const { data } = await supabase.rpc("public_busy_slots", { p_start: start, p_end: end });
  bookingsCache = data || [];
  return bookingsCache;
}

async function loadGoogleBusy(startIso, endIso, force=false) {
  if (!supabase || !settings.calendar_connected) return googleBusyCache;
  const key = startIso + "|" + endIso;
  if (!force && key === googleBusyKey && Date.now() - googleBusyAt < 60000) return googleBusyCache;
  try {
    const { data, error } = await supabase.functions.invoke("calendar-busy", { body: { start: startIso, end: endIso } });
    if (!error && data && data.ok && Array.isArray(data.busy)) { googleBusyCache = data.busy; googleBusyKey = key; googleBusyAt = Date.now(); }
    // Falha do Google: mantém cache anterior / segue só com banco (fail-open).
  } catch (e) { /* fail-open */ }
  return googleBusyCache;
}
function monthRangeIso(year, month) { return [`${year}-${String(month+1).padStart(2,"0")}-01`, toISODate(new Date(year, month+1, 0))]; }

// Carrega `count` meses seguidos no bookingsCache (para o próximo horário e o avanço automático).
async function loadBookingsForMonths(year, month, count) {
  if (!supabase) return [];
  let all = [];
  for (let k = 0; k < count; k++) {
    const y = year + Math.floor((month + k) / 12);
    const m = (month + k) % 12;
    const start = `${y}-${String(m + 1).padStart(2, "0")}-01`;
    const end = toISODate(new Date(y, m + 1, 0));
    const { data } = await supabase.rpc("public_busy_slots", { p_start: start, p_end: end });
    all = all.concat(data || []);
  }
  bookingsCache = all;
  return all;
}

// Próximo horário livre de um serviço a partir de fromDate (usa o bookingsCache já carregado).
function nextSlotForService(svc, fromDate, maxDays = 45) {
  const start = new Date(fromDate); start.setHours(0, 0, 0, 0);
  for (let i = 0; i < maxDays; i++) {
    const d = new Date(start); d.setDate(d.getDate() + i);
    if (isBlocked(d)) continue;
    const slots = computeSlots(d, svc);
    if (slots.length) return { date: d, time: slots[0] };
  }
  return null;
}

async function findNextAvailableDay(fromDate) {
  if (!selectedService) return null;
  await loadBookingsForMonths(fromDate.getFullYear(), fromDate.getMonth(), 3);
  const [gs] = monthRangeIso(fromDate.getFullYear(), fromDate.getMonth()); const [, ge] = monthRangeIso(fromDate.getFullYear(), fromDate.getMonth() + 2); await loadGoogleBusy(gs, ge);
  return nextSlotForService(selectedService, fromDate);
}

// Cartão PRÓXIMO HORÁRIO: o próximo horário livre real, de qualquer procedimento.
async function renderNextSlot() {
  const card = $("nextslot-card"), value = $("nextslot-value"), btn = $("nextslot-btn");
  if (!supabase || !services.length) { nextSlotAvailable = false; show(card, false); return; }
  nextSlotAvailable = true;
  show(card, !$("step-1").hidden);
  value.textContent = "carregando…";
  btn.disabled = true;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  await loadBookingsForMonths(today.getFullYear(), today.getMonth(), 3);
  const [ngs] = monthRangeIso(today.getFullYear(), today.getMonth()); const [, nge] = monthRangeIso(today.getFullYear(), today.getMonth() + 2); await loadGoogleBusy(ngs, nge);
  let found = null;
  for (const svc of services) {
    const cand = nextSlotForService(svc, today);
    if (cand && (!found || cand.date < found.date || (toISODate(cand.date) === toISODate(found.date) && cand.time < found.time))) found = cand;
  }
  if (!found) { nextSlotAvailable = false; value.textContent = "Sem horários nos próximos dias"; btn.disabled = true; return; }
  const diff = Math.round((new Date(found.date).setHours(0, 0, 0, 0) - today) / 86400000);
  value.textContent = diff === 0 ? `Hoje, ${found.time}` : diff === 1 ? `Amanhã, ${found.time}` : `${WEEKDAYS_SHORT[found.date.getDay()]}, ${found.date.getDate()} ${MONTHS_SHORT[found.date.getMonth()]} · ${found.time}`;
  btn.disabled = false;
}

// ---------- página da cliente ----------
function renderStudio() {
  $("studio-name").textContent = settings.studio_name || "Sobrancelhas de Ouro";
  $("welcome-headline").textContent = settings.welcome_headline || "O estúdio número 1 em design de sobrancelhas";
  $("studio-tagline").textContent = settings.tagline || "";
  const hero = $("hero-image"), fb = $("hero-fallback");
  if (settings.hero_image_url) { hero.src = settings.hero_image_url; hero.hidden = false; fb.hidden = true; }
  else { hero.hidden = true; fb.hidden = false; }
  const whats = onlyDigits(settings.whatsapp || "");
  const msg = `Olá! Gostaria de falar com o ${settings.studio_name || "estúdio"}.`;
  // Avatar da Bee: aparece sempre. Com WhatsApp cadastrado, abre a conversa;
  // sem WhatsApp, o clique avisa em vez de navegar (nunca aponta para "#").
  const fl = $("float-whats");
  if (whats) { fl.href = waLink(whats, msg); fl.target = "_blank"; }
  else { fl.removeAttribute("href"); fl.removeAttribute("target"); }
  fl.style.display = "flex";
  const badge = locationBadgeText();
  show($("loc-badge"), !!badge);
  $("loc-badge-text").textContent = badge;
  $("loc-tooltip-address").textContent = settings.address || "";
  $("footer-address").textContent = settings.address || "";
  const hoursTxt = workingHours.length
    ? workingHours.map((h) => {
        if (h.closed) return `${WEEKDAYS[h.weekday].slice(0, 3)}: Fechado`;
        const lunch = validLunch(h);
        const lunchTxt = lunch ? ` (almoço ${minToTime(lunch.start)}–${minToTime(lunch.end)})` : "";
        return `${WEEKDAYS[h.weekday].slice(0, 3)}: ${String(h.open_time).slice(0, 5)} às ${String(h.close_time).slice(0, 5)}${lunchTxt}`;
      }).join(" · ")
    : "";
  $("footer-hours").textContent = hoursTxt;
}

let servicesExpanded = false;
function renderServices() {
  const list = $("services-list");
  list.innerHTML = "";
  show($("services-empty"), services.length === 0);
  const shown = servicesExpanded ? services : services.slice(0, 3);
  shown.forEach((svc) => {
    const b = document.createElement("button");
    b.className = "service-row" + (selectedService && selectedService.id === svc.id ? " selected" : "");
    b.innerHTML = `<span class="service-icon">✦</span>
      <span class="service-info"><strong>${escapeHtml(svc.name)}</strong><span class="muted">${svc.duration_min} min</span></span>
      <span class="service-arrow">›</span>`;
    b.onclick = () => { selectedService = svc; renderServices(); showServiceDetail(svc); };
    list.appendChild(b);
  });
  const allBtn = $("services-all");
  show(allBtn, services.length > 3);
  allBtn.textContent = servicesExpanded ? "✦ Ver menos procedimentos" : `✦ Ver todos os procedimentos (${services.length})`;
  allBtn.setAttribute("aria-expanded", servicesExpanded ? "true" : "false");
}

// Tela de detalhe do serviço (etapa intermediária entre a lista e o calendário).
function renderServiceDetail(svc) {
  const el = $("service-detail");
  const signal = Math.round(svc.price_cents * (settings.signal_percent || 0) / 100);
  const photoUrl = svc.image_url || settings.hero_image_url;
  const photo = photoUrl
    ? `<img class="detail-photo" src="${escapeHtml(photoUrl)}" alt="${escapeHtml(svc.name)}">`
    : `<div class="detail-photo detail-photo-fallback">✦</div>`;
  el.innerHTML = `
    ${photo}
    <h2>${escapeHtml(svc.name)}</h2>
    <p class="rating">★★★★★ <strong>5,0</strong></p>
    ${svc.description ? `<p class="muted">${escapeHtml(svc.description)}</p>` : ""}
    ${svc.included_items && svc.included_items.length ? `<h3>O que está incluso no valor:</h3><ul class="included">${svc.included_items.map((i) => `<li>✓ ${escapeHtml(i)}</li>`).join("")}</ul>` : ""}
    <div class="detail-price-row"><span class="detail-price">${fmtBRL(svc.price_cents)}</span><span class="muted">${svc.duration_min} min</span></div>
    ${signal ? `<p class="signal">Sinal de ${fmtBRL(signal)} via Pix para garantir seu horário.</p>` : ""}
    <button class="btn-dark" id="detail-agendar" type="button">Agendar</button>`;
  $("detail-agendar").onclick = () => { selectedDate = null; selectedTime = null; goStep(2); renderCalendar(true); };
}
function showServiceDetail(svc) {
  renderServiceDetail(svc);
  navigateView("detail");
}

function renderBenefits() {
  const card = $("benefits-card"), list = $("benefits-list");
  // Só aparece na lista de serviços (nunca por cima de outra etapa).
  show(card, benefits.length > 0 && !$("step-1").hidden);
  list.innerHTML = "";
  benefits.forEach((b) => {
    const d = document.createElement("div");
    d.className = "benefit";
    d.innerHTML = `${b.image_url ? `<img src="${escapeHtml(b.image_url)}" alt="${escapeHtml(b.title)}">` : `<div class="benefit-circle" aria-hidden="true">✦</div>`}
      <div class="benefit-text"><h3>${escapeHtml(b.title)}</h3><p>${escapeHtml(b.description || "")}</p></div>`;
    list.appendChild(d);
  });
}

// Seções da home: só aparecem na lista de serviços. Nas demais etapas a tela
// é só stepper + etapa ativa (como no referência) — nada empilhado embaixo.
let nextSlotAvailable = false;
const BOOKING_VIEWS = ["list", "detail", "date", "data", "done"];
function previousBookingView(name) {
  return { detail: "list", date: "detail", data: "date", done: "list" }[name] || "list";
}
function canShowBookingView(name) {
  if (name === "list") return true;
  if (name === "detail" || name === "date") return !!selectedService;
  if (name === "data") return !!(selectedService && selectedDate && selectedTime);
  if (name === "done") return !!lastBooking;
  return false;
}
// Só desenha a etapa (sem mexer no histórico). Quem navega é navigateView,
// e o botão físico/gesto do celular chega aqui pelo popstate — assim cada
// etapa é uma entrada do histórico e voltar anda uma etapa por vez, em vez
// de sair da página/app.
function showView(name) {
  currentView = BOOKING_VIEWS.includes(name) ? name : "list";
  name = currentView;
  const map = { list: "step-1", detail: "step-detail", date: "step-2", data: "step-3", done: "step-done" };
  ["step-1", "step-detail", "step-2", "step-3", "step-done"].forEach((id) => show($(id), id === map[name]));
  const isList = name === "list";
  show($("welcome-section"), isList);
  show($("gold-stars"), isList && !adminVisible); // estrelinhas só na primeira página
  show($("stars-row"), isList);
  show($("booking-footer"), isList);
  show($("benefits-card"), isList && benefits.length > 0);
  show($("nextslot-card"), isList && nextSlotAvailable);
  show($("loc-tooltip"), false);
  show($("stars-tooltip"), false);
  const stepNum = name === "list" || name === "detail" ? 1 : name === "date" ? 2 : name === "data" ? 3 : 4;
  document.querySelectorAll("#steps li").forEach((li) => {
    const s = Number(li.dataset.step);
    li.classList.toggle("active", s === stepNum);
    li.classList.toggle("done", s < stepNum);
    const dot = li.querySelector(".step-dot");
    if (dot) dot.textContent = s < stepNum ? "✓" : String(s);
  });
  if (isList) {
    // Home sempre abre/volta no topo da página (boas-vindas), nunca já
    // rolada até o cartão de agendamento. O segundo frame vence uma
    // eventual restauração de rolagem do navegador/PWA.
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    requestAnimationFrame(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
  } else {
    // Nas etapas internas, rola até o topo do cartão das etapas.
    const card = $("steps-card");
    if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}
function goStep(n) { navigateView(n === 1 ? "list" : n === 2 ? "date" : "data"); }

// Avança uma etapa registrando no histórico do navegador/PWA. A URL não
// muda (sem hash novo): só o estado guarda em que etapa a cliente está.
function navigateView(name, { replace = false } = {}) {
  if (!BOOKING_VIEWS.includes(name)) name = "list";
  if (name === currentView && !replace) { showView(name); return; }
  const url = window.location.pathname + window.location.search;
  if (replace) window.history.replaceState({ sdoView: name }, "", url);
  else window.history.pushState({ sdoView: name }, "", url);
  showView(name);
}
// Botões "← Voltar": usam o próprio histórico, igual ao botão físico do
// celular. Sem entrada correspondente (ex.: estado perdido), volta uma
// etapa substituindo a entrada atual — nunca cria loop.
function goBackStep() {
  if (currentView === "list") return;
  const state = window.history.state;
  if (state && state.sdoView === currentView) { window.history.back(); return; }
  navigateView(previousBookingView(currentView), { replace: true });
}
// Voltar/avançar do navegador ou gesto do celular.
function handleHistoryNavigation(event) {
  if (isAdminRoute()) { showAdmin(true); return; }
  // Página pública: limpa qualquer hash de ADM herdado e nunca mostra painel.
  if (/^#\/?adm$/.test(window.location.hash)) {
    window.history.replaceState({ sdoView: "list" }, "", window.location.pathname + window.location.search);
  }
  showAdmin(false);
  let name = event && event.state && BOOKING_VIEWS.includes(event.state.sdoView) ? event.state.sdoView : "list";
  if (!canShowBookingView(name)) {
    // Etapa sem os dados dela (ex.: voltar depois de "fazer outro
    // agendamento"): cai pra lista e corrige a entrada, sem empilhar outra.
    name = "list";
    window.history.replaceState({ sdoView: name }, "", window.location.pathname + window.location.search);
  }
  showView(name);
}

function isBlocked(date) {
  const iso = toISODate(date);
  return blockedDays.some((b) => b.date === iso);
}

function computeSlots(date, svc) {
  const wh = workingHours.find((h) => h.weekday === date.getDay());
  if (!wh || wh.closed || !wh.open_time || !wh.close_time) return [];
  if (isBlocked(date)) return [];
  const open = timeToMin(wh.open_time), close = timeToMin(wh.close_time);
  const dur = svc.duration_min || 60;
  const iso = toISODate(date);
  const taken = bookingsCache.filter((b) => b.date === iso).map((b) => [timeToMin(b.start_time), timeToMin(b.end_time)])
    .concat(googleBusyCache.filter((g) => g.date === iso).map((g) => [g.start_min, g.end_min]));
  // Com almoço, o dia vira dois períodos: manhã [abertura, início do
  // almoço] e tarde [fim do almoço, fechamento]. O atendimento só aparece
  // se TERMINAR até o início do almoço (ex.: almoço 11:00–13:00 e
  // procedimento de 60 min: o último da manhã começa 10:00 e termina
  // 11:00). A grade de cada período começa no início dele — a tarde
  // recomeça no fim do almoço mesmo se a duração não alinhar com a abertura.
  const lunch = validLunch(wh);
  const periods = lunch ? [[open, lunch.start], [lunch.end, close]] : [[open, close]];
  const slots = [];
  const now = new Date();
  const minStart = toISODate(date) === toISODate(now) ? now.getHours() * 60 + now.getMinutes() + 1 : 0;
  for (const [periodStart, periodEnd] of periods) {
    for (let t = periodStart; t + dur <= periodEnd; t += dur) {
      if (t < minStart) continue;
      const overlap = taken.some(([s, e]) => t < e && t + dur > s);
      if (!overlap) slots.push(minToTime(t));
    }
  }
  return slots;
}

// Dia da semana fechado em working_hours (sem horários cadastrados, não bloqueia tudo).
function isDayClosed(date) {
  if (!workingHours.length) return false;
  const wh = workingHours.find((h) => h.weekday === date.getDay());
  return !wh || !!wh.closed;
}

let calRenderToken = 0;
let slotsRenderToken = 0;

// Grade do mês, síncrona: monta os dias antes de qualquer await, então uma
// falha ou lentidão no carregamento nunca deixa o mês vazio.
function buildCalendarGrid() {
  const grid = $("calendar-grid");
  grid.innerHTML = "";
  const year = calCursor.getFullYear(), month = calCursor.getMonth();
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  for (let i = 0; i < first.getDay(); i++) grid.appendChild(document.createElement("span"));
  for (let d = 1; d <= daysInMonth; d++) {
    const date = new Date(year, month, d);
    const btn = document.createElement("button");
    btn.textContent = d;
    const past = date < today;
    const closed = isDayClosed(date);
    btn.disabled = past || isBlocked(date) || closed;
    if (closed && !past) btn.classList.add("closed");
    if (toISODate(date) === toISODate(today)) btn.classList.add("today");
    if (selectedDate && toISODate(date) === toISODate(selectedDate)) btn.classList.add("selected");
    // Dia lotado (aberto, sem vagas): apagado, mas clicável (mostra "100% horários preenchidos").
    if (selectedService && !past && !isBlocked(date) && !closed && computeSlots(date, selectedService).length === 0) btn.classList.add("full");
    btn.onclick = () => { selectedDate = date; selectedTime = null; renderCalendar(); };
    grid.appendChild(btn);
  }
}

async function renderCalendar(autoAdvance = false) {
  const myToken = ++calRenderToken;
  const title = $("cal-title");
  title.textContent = calCursor.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  $("selected-service-title").textContent = selectedService ? selectedService.name : "Escolha a data";
  $("selected-service-meta").textContent = selectedService ? `${fmtBRL(selectedService.price_cents)} · ${selectedService.duration_min} min` : "";
  buildCalendarGrid();
  try { await loadBookingsForMonth(calCursor.getFullYear(), calCursor.getMonth()); const [gs, ge] = monthRangeIso(calCursor.getFullYear(), calCursor.getMonth()); await loadGoogleBusy(gs, ge); } catch (e) { /* mantém a grade com o cache */ }
  if (myToken !== calRenderToken) return; // uma renderização mais recente assumiu
  buildCalendarGrid();
  const year = calCursor.getFullYear(), month = calCursor.getMonth();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  // Avanço automático para o próximo dia com vaga (só ao entrar no calendário).
  // findNextAvailableDay retorna {date, time} — não um Date (esse erro quebrava
  // o calendário e deixava a grade vazia ao trocar de mês).
  if (autoAdvance && !selectedDate && selectedService) {
    const next = await findNextAvailableDay(today);
    if (myToken !== calRenderToken) return;
    if (next) {
      selectedDate = next.date;
      if (next.date.getMonth() !== month || next.date.getFullYear() !== year) calCursor = new Date(next.date.getFullYear(), next.date.getMonth(), 1);
      await renderCalendar(false);
      return;
    }
  }
  renderSlots();
}

async function renderSlots() {
  const myToken = ++slotsRenderToken;
  const list = $("slots-list");
  list.innerHTML = "";
  show($("slots-empty"), false);
  show($("slots-closed"), false);
  show($("slots-loading"), false);
  if (!selectedDate || !selectedService) { $("slots-day-label").textContent = ""; return; }
  $("slots-day-label").textContent = `— ${fmtDateBR(selectedDate)}`;
  // Dia fechado/bloqueado: mensagem própria, nunca "100% horários preenchidos".
  if (isDayClosed(selectedDate) || isBlocked(selectedDate)) { show($("slots-closed"), true); return; }
  show($("slots-loading"), true);
  try { await loadBookingsForMonth(selectedDate.getFullYear(), selectedDate.getMonth()); const [gs, ge] = monthRangeIso(selectedDate.getFullYear(), selectedDate.getMonth()); await loadGoogleBusy(gs, ge); } catch (e) { /* usa o cache */ }
  if (myToken !== slotsRenderToken) return; // uma renderização mais recente assumiu
  show($("slots-loading"), false);
  // Sem duplicatas, mesmo se duas renderizações concorrerem.
  const slots = [...new Set(computeSlots(selectedDate, selectedService))];
  show($("slots-empty"), slots.length === 0);
  slots.forEach((t) => {
    const b = document.createElement("button");
    b.textContent = t;
    if (selectedTime === t) b.classList.add("selected");
    b.onclick = () => { selectedTime = t; renderSlots(); };
    list.appendChild(b);
  });
  if (selectedTime && !slots.includes(selectedTime)) selectedTime = null;
}

function renderSummary() {
  if (!selectedService || !selectedDate || !selectedTime) return;
  const signal = Math.round(selectedService.price_cents * (settings.signal_percent || 0) / 100);
  $("booking-summary").innerHTML = `
    <div class="summary-row"><span class="summary-label">SERVIÇO</span><strong>${escapeHtml(selectedService.name)}</strong></div>
    <div class="summary-row"><span class="summary-label">QUANDO</span><strong>${fmtWhen(selectedDate, selectedTime)}</strong></div>
    <div class="summary-row"><span class="summary-label">VALOR</span><strong>${fmtBRL(selectedService.price_cents)}</strong>${signal ? `<span class="muted"> · Sinal via Pix: ${fmtBRL(signal)}</span>` : ""}</div>`;
}

async function syncCalendar(booking) {
  // Tenta a Edge Function; se não estiver configurada, não falha o agendamento.
  if (!supabase || !settings.calendar_connected) return { synced: false, reason: "Google Agenda não conectado" };
  try {
    const { data, error } = await supabase.functions.invoke("create-calendar-event", {
      body: { booking, studio: { name: settings.studio_name, address: settings.address } },
    });
    if (error) throw error;
    if (data && data.eventId) return { synced: true, eventId: data.eventId };
    return { synced: false, reason: (data && data.reason) || "Função sem evento" };
  } catch (e) { return { synced: false, reason: String(e.message || e) }; }
}

async function submitBooking() {
  const name = $("f-name").value.trim();
  const whats = onlyDigits($("f-whats").value);
  const cpf = onlyDigits($("f-cpf").value);
  const fail = (m) => showToast(m);
  if (!selectedService || !selectedDate || !selectedTime) return fail("Escolha o procedimento, a data e o horário.");
  if (name.length < 2) return fail("Digite seu nome.");
  if (whats.length < 10) return fail("Digite seu WhatsApp.");
  const signalPreview = Math.round(selectedService.price_cents * (settings.signal_percent || 0) / 100);
  if (signalPreview > 0 && cpf.length !== 11) return fail("Digite seu CPF para o sinal.");
  if (!supabase) return fail("Supabase não configurado. Configure o config.js (ver README).");

  const btn = $("confirm-booking");
  btn.disabled = true; btn.textContent = "Confirmando…";
  try {
    // Rechecagem anti-corrida: banco + Google Agenda frescos antes de gravar.
    await loadBookingsForMonth(selectedDate.getFullYear(), selectedDate.getMonth());
    const [gs, ge] = monthRangeIso(selectedDate.getFullYear(), selectedDate.getMonth());
    await loadGoogleBusy(gs, ge, true);
    if (!computeSlots(selectedDate, selectedService).includes(selectedTime)) {
      btn.disabled = false; btn.textContent = "Confirmar agendamento";
      return fail("Esse horário acabou de ser ocupado. Escolha outro horário, por favor.");
    }
    // Criação validada no servidor (preço/duração/sinal do banco).
    const { data: booking, error } = await supabase.rpc("create_public_booking", {
      p_service_id: selectedService.id, p_name: name, p_whatsapp: whats,
      p_cpf: cpf, p_date: toISODate(selectedDate), p_start: selectedTime,
    });
    if (error) throw error;
    booking.client_name = name; booking.client_whatsapp = whats;
    const signal = booking.signal_cents ?? signalPreview;

    const sync = await syncCalendar(booking);
    if (sync.synced) {
      await supabase.rpc("mark_booking_calendar_synced", { p_booking_id: booking.id, p_event_id: sync.eventId });
      booking.calendar_synced = true;
    }
    lastBooking = booking;

    // Confirmação substitui a etapa de dados no histórico: voltar daqui
    // retorna à data, não ao formulário já enviado.
    navigateView("done", { replace: true });
    $("done-summary").innerHTML = `<strong>${escapeHtml(name)}</strong><br>${escapeHtml(selectedService.name)}<br>${fmtWhen(selectedDate, selectedTime)}<br>Total: <strong>${fmtBRL(selectedService.price_cents)}</strong>`;
    const sigEl = $("done-signal");
    if (signal) { sigEl.textContent = `Sinal via Pix: ${fmtBRL(signal)}${settings.pix_key ? ` — chave Pix: ${settings.pix_key}` : ""}. O restante é pago no dia.`; show(sigEl, true); }
    else show(sigEl, false);
    // QR Code do Pix com o valor do sinal (o agendamento continua pendente até você aprovar no ADM).
    if (signal && settings.pix_key) {
      const txid = `SOB${String(booking.id || "").replace(/-/g, "").slice(0, 20)}`;
      renderPixQr(buildPixPayload({ key: settings.pix_key, name: settings.studio_name || "Sobrancelhas de Ouro", amountCents: signal, txid }));
    } else show($("done-pix"), false);
    $("done-sync").textContent = booking.calendar_synced ? "✓ Sincronizado com o Google Agenda." : "Agendamento salvo. Google Agenda: não sincronizado (verifique a conexão no painel ADM).";
    const studioWhats = onlyDigits(settings.whatsapp || "");
    const msg = `Olá! Sou ${name}, acabei de agendar ${selectedService.name} para ${fmtDateBR(selectedDate)} às ${selectedTime}. Pode confirmar, por favor?`;
    show($("done-whats"), !!studioWhats);
    if (studioWhats) $("done-whats").href = waLink(studioWhats, msg);
    // Botão "Receber no meu WhatsApp": abre o WhatsApp da própria cliente com o resumo (ainda pendente de aprovação).
    const myMsg = `Olá! Meu agendamento no ${settings.studio_name || "Sobrancelhas de Ouro"}: ${selectedService.name} — ${fmtDateBR(selectedDate)} às ${selectedTime}. Total: ${fmtBRL(selectedService.price_cents)}${signal ? ` — sinal via Pix: ${fmtBRL(signal)}` : ""}${settings.address ? `\nEndereço: ${settings.address}` : ""}\nA confirmação vai ser enviada pelo WhatsApp.`;
    $("done-my-whats").href = waLink(whats, myMsg);
    await loadBookingsForMonth(selectedDate.getFullYear(), selectedDate.getMonth());
  } catch (e) {
    showToast("Não foi possível confirmar: " + (e.message || e) + ". Tente outro horário.");
  } finally {
    btn.disabled = false; btn.textContent = "Confirmar agendamento";
  }
}

// ---------- ADM ----------
function isAdminRoute() {
  // ADM é uma página separada (adm.html). Hash #/adm na página pública
  // NUNCA abre o painel — voltar/avançar na cliente fica só no agendamento.
  return /(?:^|\/)adm\.html$/.test(window.location.pathname);
}
async function adminSessionState() {
  if (!supabase) return "none";
  const { data } = await supabase.auth.getSession();
  if (!data.session) return "none";
  const { data: ok } = await supabase.rpc("am_i_admin");
  return ok === true ? "admin" : "denied";
}
async function adminSessionOk() { return (await adminSessionState()) === "admin"; }
async function showAdmin(on) {
  if (adminVisible === on) return;
  adminVisible = on;
  show($("view-booking"), !on);
  show($("view-admin"), on);
  show($("gold-stars"), !on && currentView === "list");
  if (!on) return;
  const state = await adminSessionState();
  const ok = state === "admin";
  show($("admin-login"), !ok);
  show($("admin-denied"), state === "denied");
  show($("admin-panel"), ok);
  if (ok) {
    const { data } = await supabase.from("settings").select("*").eq("id", 1).maybeSingle();
    if (data) settings = { ...settings, ...data };
    loadAdmin();
  }
}
function switchTab(name) {
  document.querySelectorAll("#admin-tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".admin-tab").forEach((s) => show(s, s.id === `tab-${name}`));
}

async function uploadImage(file, prefix = "") {
  if (!supabase || !file) return null;
  const path = `${prefix}${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const { error } = await supabase.storage.from("studio-images").upload(path, file, { upsert: true });
  if (error) throw error;
  const { data } = supabase.storage.from("studio-images").getPublicUrl(path);
  return data.publicUrl;
}
// Mensagem legível para um erro de upload do Storage.
function friendlyUploadError(err) {
  const m = (err && err.message) || String(err || "erro desconhecido");
  if (/row-level security|not authorized|permission|JWT|unauthorized/i.test(m)) return "sem permissão para enviar imagens no Storage";
  if (/Failed to fetch|NetworkError|network|timeout|abort/i.test(m)) return "falha de conexão com o servidor";
  return m;
}
// Upload com 1 tentativa automática antes de desistir (a falha é intermitente:
// às vezes falha e na repetição, com o mesmo arquivo, funciona).
async function uploadImageWithRetry(file, prefix = "") {
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try { return await uploadImage(file, prefix); }
    catch (e) { lastErr = e; if (attempt === 1) await new Promise((r) => setTimeout(r, 800)); }
  }
  throw lastErr;
}
// Desabilita o botão Salvar enquanto salva (evita duplo clique) e restaura depois.
function setSaving(btn, saving) {
  if (!btn) return;
  if (saving) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = "Salvando…"; }
  else { btn.disabled = false; if (btn.dataset.label) btn.textContent = btn.dataset.label; }
}

async function loadAdmin() {
  if (!supabase) { show($("admin-config-warning"), true); return; }
  show($("admin-config-warning"), false);
  await loadAdminBookings();
  await loadAdminServices();
  await loadAdminHours();
  await loadAdminBenefits();
  fillStudioForm();
  renderCalendarAdmin();
}

async function loadAdminBookings() {
  const dateInput = $("admin-bookings-date");
  if (!dateInput.value) dateInput.value = toISODate(new Date());
  const status = $("admin-bookings-status").value;
  let q = supabase.from("bookings").select("*").eq("date", dateInput.value).order("start_time");
  if (status) q = q.eq("status", status);
  const { data } = await q;
  const list = $("admin-bookings-list");
  list.innerHTML = "";
  if (!data || !data.length) { list.innerHTML = `<p class="muted">Nenhum agendamento neste dia.</p>`; return; }
  data.forEach((b) => {
    const d = document.createElement("div");
    d.className = "admin-item";
    d.innerHTML = `<div><strong>${escapeHtml(b.client_name)}</strong> — ${escapeHtml(b.service_name)}<br>
      ${b.start_time.slice(0, 5)} às ${b.end_time.slice(0, 5)} · ${fmtBRL(b.price_cents)}<br>
      <span class="badge ${b.status}">${STATUS_LABEL[b.status] || b.status}</span>
      <span class="badge ${b.calendar_synced ? "synced" : "not-synced"}">${b.calendar_synced ? "✓ Google Agenda" : "não sincronizado"}</span><br>
      <span class="muted">${escapeHtml(b.client_whatsapp)}${b.client_cpf ? ` · CPF ${escapeHtml(b.client_cpf)}` : ""}</span></div>
      <div class="actions">
        <select data-id="${b.id}" class="booking-status">
          ${Object.entries(STATUS_LABEL).map(([v, l]) => `<option value="${v}" ${b.status === v ? "selected" : ""}>${l}</option>`).join("")}
        </select>
        <a href="${waLink(b.client_whatsapp, b.status === "confirmed" ? clientConfirmMessage(b) : `Olá ${b.client_name}! Sobre seu agendamento de ${b.service_name} em ${fmtBookingDate(b.date)} às ${b.start_time.slice(0, 5)}.`)}" target="_blank" rel="noopener"><button>WhatsApp</button></a>
      </div>`;
    list.appendChild(d);
  });
  list.querySelectorAll(".booking-status").forEach((sel) => {
    sel.onchange = async () => {
      const { error: statusError } = await supabase.from("bookings").update({ status: sel.value }).eq("id", sel.dataset.id);
      if (statusError) { showToast("Não consegui mudar o status: " + statusError.message); loadAdminBookings(); return; }
      // Ao confirmar, abre direto o WhatsApp da cliente com a mensagem de confirmação pronta.
      if (sel.value === "confirmed") {
        const b = (data || []).find((x) => String(x.id) === String(sel.dataset.id));
        if (b) window.open(waLink(b.client_whatsapp, clientConfirmMessage(b)), "_blank");
      }
      loadAdminBookings();
    };
  });
}

async function loadAdminServices() {
  const { data } = await supabase.from("services").select("*").order("sort_order").order("name");
  const list = $("admin-services-list");
  list.innerHTML = "";
  (data || []).forEach((svc) => {
    const d = document.createElement("div");
    d.className = "admin-item";
    d.innerHTML = `${svc.image_url ? `<img src="${escapeHtml(svc.image_url)}" style="width:80px;height:50px;object-fit:cover;border-radius:8px" alt="">` : ""}
      <div><strong>${escapeHtml(svc.name)}</strong> — ${fmtBRL(svc.price_cents)} · ${svc.duration_min} min ${svc.active ? "" : "(inativo)"}<br><span class="muted">${escapeHtml(svc.description || "")}</span></div>
      <div class="actions"><button data-edit="${svc.id}">Editar</button><button data-del="${svc.id}">Excluir</button></div>`;
    list.appendChild(d);
  });
  list.querySelectorAll("[data-edit]").forEach((b) => b.onclick = async () => {
    const { data } = await supabase.from("services").select("*").eq("id", b.dataset.edit).single();
    if (!data) return;
    $("svc-id").value = data.id; $("svc-name").value = data.name;
    $("svc-price").value = (data.price_cents / 100).toFixed(2);
    $("svc-duration").value = data.duration_min; $("svc-desc").value = data.description || "";
    $("svc-included").value = (data.included_items || []).join("\n");
    $("svc-active").checked = !!data.active;
    $("svc-image").value = "";
    if (data.image_url) { $("svc-preview").src = data.image_url; $("svc-preview").hidden = false; }
    else { $("svc-preview").src = ""; $("svc-preview").hidden = true; }
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  list.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
    if (!confirm("Excluir este procedimento?")) return;
    const { error } = await supabase.from("services").delete().eq("id", b.dataset.del);
    if (error) return showToast("Não consegui excluir (pode ter agendamento ligado): " + error.message, 6000);
    loadAdminServices(); await loadAll(); renderServices();
  });
}

async function loadAdminHours() {
  const { data } = await supabase.from("working_hours").select("*").order("weekday");
  const list = $("admin-hours-list");
  list.innerHTML = "";
  (data || []).forEach((h) => {
    const d = document.createElement("div");
    d.className = "admin-item";
    // Almoço é opcional e por dia da semana: os dois campos vazios = sem
    // almoço. Antes da migração as colunas não vêm no select e os campos
    // simplesmente abrem vazios, sem quebrar o painel.
    d.innerHTML = `<div class="hours-day"><strong>${WEEKDAYS[h.weekday]}</strong>
      <div class="hours-fields">
        <label>Abertura <input type="time" value="${h.open_time ? String(h.open_time).slice(0, 5) : "09:00"}" data-open="${h.weekday}"></label>
        <label>Fechamento <input type="time" value="${h.close_time ? String(h.close_time).slice(0, 5) : "18:00"}" data-close="${h.weekday}"></label>
        <label>Início do almoço <input type="time" value="${h.lunch_start_time ? String(h.lunch_start_time).slice(0, 5) : ""}" data-lunch-start="${h.weekday}"></label>
        <label>Fim do almoço <input type="time" value="${h.lunch_end_time ? String(h.lunch_end_time).slice(0, 5) : ""}" data-lunch-end="${h.weekday}"></label>
        <label class="hours-closed"><input type="checkbox" ${h.closed ? "checked" : ""} data-closed="${h.weekday}"> Fechado</label>
      </div>
      <p class="muted small">Almoço opcional: deixe os dois campos vazios para não ter almoço. Com almoço, o último atendimento da manhã termina até o início dele.</p></div>
      <div class="actions"><button data-save-hours="${h.weekday}">Salvar</button></div>`;
    list.appendChild(d);
  });
  list.querySelectorAll("[data-save-hours]").forEach((b) => b.onclick = async () => {
    const wd = Number(b.dataset.saveHours);
    const dayName = WEEKDAYS[wd];
    const open = list.querySelector(`[data-open="${wd}"]`).value;
    const close = list.querySelector(`[data-close="${wd}"]`).value;
    const lunchStart = list.querySelector(`[data-lunch-start="${wd}"]`).value;
    const lunchEnd = list.querySelector(`[data-lunch-end="${wd}"]`).value;
    const closed = list.querySelector(`[data-closed="${wd}"]`).checked;
    if (!closed && (!open || !close || timeToMin(open) >= timeToMin(close))) {
      return showToast(`${dayName}: a abertura precisa ser antes do fechamento.`, 5000);
    }
    if (!!lunchStart !== !!lunchEnd) {
      return showToast(`${dayName}: preencha o início E o fim do almoço — ou deixe os dois vazios para não ter almoço.`, 6000);
    }
    if (lunchStart && timeToMin(lunchStart) >= timeToMin(lunchEnd)) {
      return showToast(`${dayName}: o início do almoço precisa ser antes do fim do almoço.`, 5000);
    }
    if (lunchStart && !closed && (timeToMin(lunchStart) < timeToMin(open) || timeToMin(lunchEnd) > timeToMin(close))) {
      return showToast(`${dayName}: o almoço precisa ficar entre a abertura (${open}) e o fechamento (${close}).`, 6000);
    }
    const payload = {
      open_time: open || null,
      close_time: close || null,
      lunch_start_time: lunchStart || null,
      lunch_end_time: lunchEnd || null,
      closed,
    };
    setSaving(b, true);
    try {
      let { error } = await supabase.from("working_hours").update(payload).eq("weekday", wd);
      const missingLunchColumns = error && /lunch_(start|end)_time|schema cache|column/i.test(error.message || "");
      if (error && missingLunchColumns && !lunchStart) {
        // Migração do almoço ainda não aplicada e nada de almoço pra salvar:
        // salva o restante normalmente em vez de travar o painel.
        const { lunch_start_time, lunch_end_time, ...rest } = payload;
        ({ error } = await supabase.from("working_hours").update(rest).eq("weekday", wd));
      }
      if (error) {
        if (missingLunchColumns && lunchStart) {
          showToast("Ainda não dá pra salvar o almoço: falta aplicar a migração do banco (002_working_hours_lunch.sql). Os outros horários não foram alterados.", 7000);
        } else {
          showToast(`Não consegui salvar os horários de ${dayName}: ${error.message || error}. Tente de novo.`, 6000);
        }
        return;
      }
      await loadAdminHours();
      await loadAll();
      renderStudio();
      showToast(lunchStart ? `Horários de ${dayName} salvos, com almoço das ${lunchStart} às ${lunchEnd}.` : `Horários de ${dayName} salvos.`);
    } catch (err) {
      showToast(`Não consegui salvar os horários de ${dayName}: ${(err && err.message) || err}. Tente de novo.`, 6000);
    } finally {
      setSaving(b, false);
    }
  });
  const { data: blocked } = await supabase.from("blocked_days").select("*").order("date");
  const bl = $("admin-blocked-list");
  bl.innerHTML = "";
  (blocked || []).forEach((x) => {
    const d = document.createElement("div");
    d.className = "admin-item";
    d.innerHTML = `<div><strong>${x.date}</strong> — ${escapeHtml(x.reason || "")}</div><div class="actions"><button data-unblock="${x.id}">Remover</button></div>`;
    bl.appendChild(d);
  });
  bl.querySelectorAll("[data-unblock]").forEach((b) => b.onclick = async () => {
    const { error } = await supabase.from("blocked_days").delete().eq("id", b.dataset.unblock);
    if (error) return showToast("Não consegui remover o bloqueio: " + error.message);
    loadAdminHours(); await loadAll();
  });
}

async function loadAdminBenefits() {
  const { data } = await supabase.from("benefits").select("*").order("sort_order").order("title");
  const list = $("admin-benefits-list");
  list.innerHTML = "";
  (data || []).forEach((b) => {
    const d = document.createElement("div");
    d.className = "admin-item";
    d.innerHTML = `<div>${b.image_url ? `<img src="${escapeHtml(b.image_url)}" style="width:80px;height:50px;object-fit:cover;border-radius:8px">` : ""}<br><strong>${escapeHtml(b.title)}</strong><br><span class="muted">${escapeHtml(b.description || "")}</span></div>
      <div class="actions"><button data-ben-edit="${b.id}">Editar</button><button data-ben-del="${b.id}">Excluir</button></div>`;
    list.appendChild(d);
  });
  list.querySelectorAll("[data-ben-edit]").forEach((b) => b.onclick = async () => {
    const { data: row } = await supabase.from("benefits").select("*").eq("id", b.dataset.benEdit).single();
    if (!row) return;
    $("ben-id").value = row.id; $("ben-title").value = row.title; $("ben-desc").value = row.description || "";
    if (row.image_url) { $("ben-preview").src = row.image_url; $("ben-preview").hidden = false; }
  });
  list.querySelectorAll("[data-ben-del]").forEach((b) => b.onclick = async () => {
    if (!confirm("Excluir este benefício?")) return;
    const { error } = await supabase.from("benefits").delete().eq("id", b.dataset.benDel);
    if (error) return showToast("Não consegui excluir: " + error.message);
    loadAdminBenefits(); await loadAll(); renderBenefits();
  });
}

function fillStudioForm() {
  $("st-name").value = settings.studio_name || "";
  $("st-headline").value = settings.welcome_headline || "O estúdio número 1 em design de sobrancelhas";
  $("st-tagline").value = settings.tagline || "";
  $("st-whats").value = settings.whatsapp || "";
  $("st-address").value = settings.address || "";
  $("st-instagram").value = settings.instagram || "";
  $("st-pix").value = settings.pix_key || "";
  $("st-signal").value = settings.signal_percent || 0;
  if (settings.hero_image_url) { $("st-hero-preview").src = settings.hero_image_url; $("st-hero-preview").hidden = false; }
}

function renderCalendarAdmin() {
  $("cal-status").textContent = settings.calendar_connected ? "conectado" : "não conectado";
  $("cal-account").textContent = settings.calendar_account_email || "—";
}

// ---------- eventos ----------
function bindEvents() {
  $("cal-prev").onclick = () => { const now = new Date(); const min = new Date(now.getFullYear(), now.getMonth(), 1); const prev = new Date(calCursor.getFullYear(), calCursor.getMonth() - 1, 1); if (prev < min) return showToast("Esse mês já passou."); calCursor = prev; renderCalendar(); };
  $("cal-next").onclick = () => { const now = new Date(); const max = new Date(now.getFullYear(), now.getMonth() + 5, 1); const next = new Date(calCursor.getFullYear(), calCursor.getMonth() + 1, 1); if (next > max) return showToast("Agendamentos abertos até 180 dias."); calCursor = next; renderCalendar(); };
  $("back-to-1").onclick = goBackStep;
  $("back-to-2").onclick = goBackStep;
  $("back-to-list").onclick = goBackStep;
  $("services-all").onclick = () => {
    servicesExpanded = !servicesExpanded;
    renderServices();
    if (!servicesExpanded) $("steps-card").scrollIntoView({ behavior: "smooth", block: "start" });
  };
  $("loc-badge").onclick = () => { show($("loc-tooltip"), $("loc-tooltip").hidden); };
  $("stars-btn").onclick = () => { show($("stars-tooltip"), $("stars-tooltip").hidden); };
  $("nextslot-btn").onclick = () => {
    $("services-list").scrollIntoView({ behavior: "smooth", block: "start" });
    showToast("Escolha o procedimento pra ver os horários.");
  };
  // Avatar da Bee: sem WhatsApp cadastrado, o clique só avisa — nunca navega.
  $("float-whats").addEventListener("click", (e) => {
    if (!onlyDigits(settings.whatsapp || "")) { e.preventDefault(); showToast("O WhatsApp do estúdio ainda não foi configurado."); }
  });
  $("to-step-3").onclick = () => { if (!selectedTime) return showToast("Escolha um horário."); renderSummary(); goStep(3); };
  $("confirm-booking").onclick = submitBooking;
  $("f-whats").addEventListener("input", (e) => {
    const d = onlyDigits(e.target.value).slice(0, 11);
    if (!d) { e.target.value = ""; return; }
    if (d.length <= 2) e.target.value = `(${d}`;
    else if (d.length <= 6) e.target.value = `(${d.slice(0, 2)}) ${d.slice(2)}`;
    else if (d.length <= 10) e.target.value = `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    else e.target.value = `(${d.slice(0, 2)}) ${d.slice(2, 3)} ${d.slice(3, 7)}-${d.slice(7)}`;
  });
  $("done-pix-copy").onclick = async () => {
    const code = $("done-pix-code").textContent || "";
    try { await navigator.clipboard.writeText(code); $("done-pix-copy").textContent = "Código copiado!"; }
    catch (e) { $("done-pix-code").focus?.(); }
    setTimeout(() => { $("done-pix-copy").textContent = "Copiar código Pix"; }, 2500);
  };
  $("new-booking").onclick = () => { selectedService = null; selectedDate = null; selectedTime = null; lastBooking = null; $("f-name").value = ""; $("f-whats").value = ""; $("f-cpf").value = ""; renderServices(); navigateView("list", { replace: true }); };
  $("f-cpf").addEventListener("input", (e) => {
    const d = onlyDigits(e.target.value).slice(0, 11);
    e.target.value = d.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2");
  });

  // ADM
  $("admin-exit").onclick = () => {
    // replace (não push): voltar no navegador não retorna ao ADM.
    window.location.replace(new URL("./", window.location.href).href);
  };
  document.querySelectorAll("#admin-tabs button").forEach((b) => b.onclick = () => switchTab(b.dataset.tab));
  $("admin-login-form").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("admin-login-btn"); btn.disabled = true;
    const { error } = await supabase.auth.signInWithPassword({
      email: $("admin-email").value.trim(), password: $("admin-password").value,
    });
    btn.disabled = false;
    if (error) return showToast("E-mail ou senha incorretos.");
    $("admin-password").value = "";
    adminVisible = null; showAdmin(true);
  };
  $("admin-logout").onclick = async () => {
    await supabase.auth.signOut();
    adminVisible = null; showAdmin(true);
  };
  const deniedBtn = $("admin-denied-logout");
  if (deniedBtn) deniedBtn.onclick = async () => {
    await supabase.auth.signOut();
    adminVisible = null; showAdmin(true);
  };
  const googleBtn = $("admin-google-btn");
  if (googleBtn) googleBtn.onclick = async () => {
    googleBtn.disabled = true;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: new URL("adm.html", window.location.href).href,
        queryParams: { prompt: "select_account" },
      },
    });
    if (error) { googleBtn.disabled = false; showToast("Não consegui abrir o login Google: " + error.message); }
  };
  // Instalação do PWA ADM (manifest próprio em adm.html).
  let installPrompt = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    if (!isAdminRoute()) return;
    e.preventDefault(); installPrompt = e;
    const b = $("admin-install-btn"); if (b) show(b, true);
  });
  const installBtn = $("admin-install-btn");
  if (installBtn) installBtn.onclick = async () => {
    if (!installPrompt) return showToast("No menu do navegador, toque em “Instalar app” / “Adicionar à tela inicial”.");
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null; show(installBtn, false);
  };
  if (supabase) supabase.auth.onAuthStateChange((event) => {
    if (isAdminRoute() && ["INITIAL_SESSION", "SIGNED_IN", "SIGNED_OUT"].includes(event)) { adminVisible = null; showAdmin(true); }
  });
  $("admin-bookings-refresh").onclick = loadAdminBookings;
  $("admin-bookings-date").onchange = loadAdminBookings;
  $("admin-bookings-status").onchange = loadAdminBookings;

  $("service-form").onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.submitter || document.querySelector('#service-form button[type="submit"]');
    const name = $("svc-name").value.trim();
    if (!name) { showToast("Digite o nome do procedimento."); return; }
    setSaving(btn, true);
    try {
      let imageUrl = $("svc-preview").src && !$("svc-preview").hidden ? $("svc-preview").src : null;
      const file = $("svc-image").files[0];
      try {
        if (file) imageUrl = await uploadImageWithRetry(file, "services/");
      } catch (err) {
        // Falha no upload: avisa e NÃO limpa o formulário — é só clicar em Salvar de novo.
        showToast(`Não consegui enviar a imagem: ${friendlyUploadError(err)}. Tente de novo.`, 6000);
        return;
      }
      const payload = {
        name,
        price_cents: Math.round(Number(String($("svc-price").value || 0).replace(",", ".")) * 100),
        duration_min: Number($("svc-duration").value || 60),
        description: $("svc-desc").value.trim(),
        image_url: imageUrl,
        included_items: $("svc-included").value.split("\n").map((s) => s.trim()).filter(Boolean),
        active: $("svc-active").checked,
      };
      const id = $("svc-id").value;
      const { error } = id ? await supabase.from("services").update(payload).eq("id", id) : await supabase.from("services").insert(payload);
      if (error) throw error;
      $("service-form").reset(); $("svc-id").value = ""; $("svc-active").checked = true;
      $("svc-preview").hidden = true; $("svc-preview").src = ""; $("svc-image").value = "";
      loadAdminServices(); await loadAll(); renderServices();
      showToast("Procedimento salvo!");
    } catch (err) {
      showToast(`Não consegui salvar o procedimento: ${friendlyUploadError(err)}. Tente de novo.`, 6000);
    } finally {
      setSaving(btn, false);
    }
  };
  $("svc-clear").onclick = () => { $("service-form").reset(); $("svc-id").value = ""; $("svc-preview").hidden = true; $("svc-preview").src = ""; $("svc-image").value = ""; };

  $("svc-image").onchange = (e) => {
    const f = e.target.files[0];
    if (f) { $("svc-preview").src = URL.createObjectURL(f); $("svc-preview").hidden = false; }
  };
  $("svc-remove-image").onclick = () => { $("svc-preview").hidden = true; $("svc-preview").src = ""; $("svc-image").value = ""; };

  $("block-add").onclick = async () => {
    const date = $("block-date").value;
    if (!date) return;
    const { error } = await supabase.from("blocked_days").insert({ date, reason: $("block-reason").value.trim() });
    if (error) return showToast(/duplicate|unique/i.test(error.message) ? "Esse dia já está bloqueado." : "Não consegui bloquear: " + error.message);
    $("block-date").value = ""; $("block-reason").value = "";
    loadAdminHours(); await loadAll();
  };

  $("ben-image").onchange = (e) => {
    const f = e.target.files[0];
    if (f) { $("ben-preview").src = URL.createObjectURL(f); $("ben-preview").hidden = false; }
  };
  $("benefit-form").onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.submitter || document.querySelector('#benefit-form button[type="submit"]');
    const title = $("ben-title").value.trim();
    if (!title) { showToast("Digite o título do benefício."); return; }
    setSaving(btn, true);
    try {
      let imageUrl = $("ben-preview").src && !$("ben-preview").hidden ? $("ben-preview").src : null;
      const file = $("ben-image").files[0];
      try {
        if (file) imageUrl = await uploadImageWithRetry(file);
      } catch (err) {
        // Falha no upload: avisa e NÃO limpa o formulário — é só clicar em Salvar de novo.
        showToast(`Não consegui enviar a imagem: ${friendlyUploadError(err)}. Tente de novo.`, 6000);
        return;
      }
      const payload = { title, description: $("ben-desc").value.trim(), image_url: imageUrl };
      const id = $("ben-id").value;
      const { error } = id ? await supabase.from("benefits").update(payload).eq("id", id) : await supabase.from("benefits").insert(payload);
      if (error) throw error;
      $("benefit-form").reset(); $("ben-id").value = ""; $("ben-preview").hidden = true;
      loadAdminBenefits(); await loadAll(); renderBenefits();
      showToast("Benefício salvo!");
    } catch (err) {
      showToast(`Não consegui salvar o benefício: ${friendlyUploadError(err)}. Tente de novo.`, 6000);
    } finally {
      setSaving(btn, false);
    }
  };
  $("ben-clear").onclick = () => { $("benefit-form").reset(); $("ben-id").value = ""; $("ben-preview").hidden = true; };

  $("st-hero").onchange = (e) => {
    const f = e.target.files[0];
    if (f) { $("st-hero-preview").src = URL.createObjectURL(f); $("st-hero-preview").hidden = false; }
  };
  $("st-hero-reset").onclick = async () => {
    await supabase.from("settings").update({ hero_image_url: null }).eq("id", 1);
    settings.hero_image_url = null; renderStudio(); fillStudioForm();
  };
  $("studio-form").onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.submitter || document.querySelector('#studio-form button[type="submit"]');
    setSaving(btn, true);
    try {
      let heroUrl = settings.hero_image_url;
      const file = $("st-hero").files[0];
      try {
        if (file) heroUrl = await uploadImageWithRetry(file);
      } catch (err) {
        // Falha no upload: avisa e NÃO limpa o formulário — é só clicar em Salvar de novo.
        showToast(`Não consegui enviar a imagem: ${friendlyUploadError(err)}. Tente de novo.`, 6000);
        return;
      }
      const payload = {
        studio_name: $("st-name").value.trim() || "Sobrancelhas de Ouro",
        welcome_headline: $("st-headline").value.trim() || "O estúdio número 1 em design de sobrancelhas",
        tagline: $("st-tagline").value.trim(),
        whatsapp: onlyDigits($("st-whats").value),
        address: $("st-address").value.trim(),
        instagram: $("st-instagram").value.trim(),
        pix_key: $("st-pix").value.trim(),
        signal_percent: Math.min(100, Math.max(0, Number($("st-signal").value || 0))),
        hero_image_url: heroUrl,
      };
      let { error } = await supabase.from("settings").update(payload).eq("id", 1);
      if (error && /welcome_headline|schema cache|column/i.test(error.message || "")) {
        // Migração 004 ainda não aplicada: salva o restante sem quebrar o ADM.
        const { welcome_headline, ...rest } = payload;
        ({ error } = await supabase.from("settings").update(rest).eq("id", 1));
        if (!error) showToast("Dados salvos, mas a frase principal aguarda a atualização do banco.", 6000);
      }
      if (error) throw error;
      settings = { ...settings, ...payload };
      renderStudio(); show($("studio-saved"), true);
      setTimeout(() => show($("studio-saved"), false), 2500);
      showToast("Dados do estúdio salvos!");
    } catch (err) {
      showToast(`Não consegui salvar os dados do estúdio: ${friendlyUploadError(err)}. Tente de novo.`, 6000);
    } finally {
      setSaving(btn, false);
    }
  };

  $("cal-verify").onclick = async () => {
    if (!supabase) return;
    const btn = $("cal-verify");
    btn.disabled = true;
    $("cal-status").textContent = "verificando…";
    try {
      // Health-check de verdade: a função confere os secrets e testa a
      // troca do refresh token no Google, sem criar evento.
      const { data, error } = await supabase.functions.invoke("create-calendar-event", { body: { ping: true } });
      if (error) throw error;
      if (data && data.connected) {
        // Grava o estado: é essa flag que libera a sincronização dos
        // novos agendamentos (syncCalendar). Sem gravar, nada sincroniza.
        const payload = { calendar_connected: true };
        if (data.account) payload.calendar_account_email = data.account;
        const { error: saveError } = await supabase.from("settings").update(payload).eq("id", 1);
        if (saveError) throw new Error("conectou, mas não consegui gravar o estado: " + saveError.message);
        settings.calendar_connected = true;
        if (data.account) settings.calendar_account_email = data.account;
        renderCalendarAdmin();
        showToast("Google Agenda conectado! Novos agendamentos já criam evento.");
      } else {
        // Mostra o erro real (ex.: invalid_client = secret do Supabase
        // não combina com a autorização) em vez de "não configurado".
        settings.calendar_connected = false;
        await supabase.from("settings").update({ calendar_connected: false }).eq("id", 1);
        const missing = data && Array.isArray(data.missing) && data.missing.length ? ` — faltam: ${data.missing.join(", ")}` : "";
        const reason = (data && (data.reason || data.error)) || "resposta inesperada da função";
        $("cal-status").textContent = `não conectado: ${reason}${missing}`;
        showToast("Google Agenda não conectou — veja o status acima.", 5000);
      }
    } catch (e) {
      // Erro de transporte/função: mostra a mensagem real.
      let detail = String((e && e.message) || e);
      try {
        const ctx = e && e.context;
        if (ctx && typeof ctx.json === "function") {
          const body = await ctx.json();
          if (body && (body.reason || body.error)) detail = body.reason || body.error;
        }
      } catch { /* mantém a mensagem original */ }
      $("cal-status").textContent = `erro ao verificar: ${detail}`;
      showToast("Erro ao verificar a conexão — veja o status acima.", 5000);
    } finally {
      btn.disabled = false;
    }
  };
  $("cal-resync").onclick = async () => {
    if (!supabase) return;
    if (!settings.calendar_connected) return showToast("Conecte primeiro: clique em “Verificar conexão”.");
    const today = toISODate(new Date());
    const { data: pending, error } = await supabase.from("bookings").select("*")
      .eq("calendar_synced", false).in("status", ["pending", "confirmed"])
      .gte("date", today).order("date").order("start_time");
    if (error) return showToast("Não consegui listar os pendentes: " + error.message);
    if (!pending || !pending.length) return showToast("Nenhum agendamento pendente de sincronização.");
    if (!confirm(`Criar evento no Google Agenda para ${pending.length} agendamento(s) pendente(s)?`)) return;
    let ok = 0;
    for (const booking of pending) {
      const sync = await syncCalendar(booking);
      if (sync.synced) {
        await supabase.from("bookings").update({ calendar_synced: true, calendar_event_id: sync.eventId }).eq("id", booking.id);
        ok++;
      }
    }
    showToast(ok === pending.length ? `${ok} agendamento(s) sincronizado(s) ✓` : `${ok} de ${pending.length} sincronizados — confira os demais.`);
    await loadBookingsForMonths(new Date().getFullYear(), new Date().getMonth(), 3);
    loadAdminBookings();
  };
  $("cal-connect").onclick = () => { show($("cal-connect-help"), true); };
  $("cal-disconnect").onclick = async () => {
    if (!confirm("Desconectar o Google Agenda? Novos agendamentos não criarão eventos. Os eventos já criados não serão apagados.")) return;
    await supabase.from("settings").update({ calendar_connected: false, calendar_account_email: null }).eq("id", 1);
    settings.calendar_connected = false; settings.calendar_account_email = "";
    renderCalendarAdmin();
  };
  window.addEventListener("popstate", handleHistoryNavigation);
  window.addEventListener("hashchange", () => handleHistoryNavigation({ state: window.history.state }));
}

// ---------- boot ----------
async function boot() {
  show($("config-warning"), !isConfigured);
  bindEvents();
  if (isConfigured) {
    await loadAll();
    await renderNextSlot();
  }
  renderStudio();
  renderServices();
  renderBenefits();
  showAdmin(isAdminRoute());
  if (!isAdminRoute()) {
    if (/^#\/?adm$/.test(window.location.hash)) {
      window.history.replaceState({ sdoView: "list" }, "", window.location.pathname + window.location.search);
    }
    // Semeia a entrada inicial do histórico como a lista de procedimentos:
    // a partir daqui, cada etapa empilha uma entrada e o voltar do celular
    // anda uma etapa por vez. No ADM a URL/estado ficam intactos.
    window.history.replaceState({ sdoView: "list" }, "", window.location.pathname + window.location.search);
    showView("list");
  }
}
boot();
