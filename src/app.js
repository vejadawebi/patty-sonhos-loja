// Rotas da API da loja. O mesmo código roda no servidor (Cloudflare Worker + D1)
// e na demonstração (navegador + localStorage): só muda o "store" que guarda os dados.
import {
  STATUS, ALL_STATUS, CATS, str, digits, round2, loadSettings, payModes, mpToken, findCoupon, cleanCoupon,
  buildCatalog, cleanProduct, quote, pixPayload, normPixKey, checkPixKey, publicSettings,
} from "./shop.js";
import { PRODUCTS } from "./catalog.js";

const MP = "https://api.mercadopago.com";
const enc = new TextEncoder();

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (msg, status = 400) => json({ error: msg }, status);

async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const brl = (v) => "R$ " + (+v).toFixed(2).replace(".", ",");

/* ---------------- dados ---------------- */
const getSettings = async (store) => loadSettings(await store.getSettings());
const getCatalog = async (store) => buildCatalog(await store.productRows());
const parseOrder = (row) => row && { ...JSON.parse(row.data), num: row.num, status: row.status, created: row.created, total: row.total, pay: row.pay, mp_id: row.mp_id || undefined };
const loadOrder = async (store, num) => parseOrder(await store.getOrder(num));

async function saveStatus(store, order, status, extra = {}) {
  const hist = (order.hist || []).filter((h) => {
    const i = STATUS.indexOf(h.s);
    return status === "cancelado" ? h.s !== "cancelado" : i >= 0 && i <= STATUS.indexOf(status);
  });
  const now = Date.now();
  if (status === "cancelado") hist.push({ s: "cancelado", t: now });
  else for (const s of STATUS.slice(0, STATUS.indexOf(status) + 1)) if (!hist.some((h) => h.s === s)) hist.push({ s, t: now });
  const { num, status: _s, created, total, pay, mp_id, ...rest } = order;
  const data = { ...rest, ...extra, hist };
  await store.updateOrder(num, { status, data: JSON.stringify(data), mp_id: extra.mp_id ?? null });
  return { ...order, ...data, status };
}
// Visão pública do pedido (para a cliente acompanhar): sem telefone nem e-mail.
const publicOrder = (o) => ({
  num: o.num, created: o.created, status: o.status, pay: o.pay, total: o.total, sub: o.sub, desc: o.desc, cupom: o.cupom, frete: o.frete,
  items: o.items, ship: o.ship, hist: o.hist, rastreio: o.rastreio || "", nome: o.cliente.nome, obs: o.obs || "", pix: o.status === "recebido" ? o.pix : undefined,
});

/* ---------------- avisos automáticos (Telegram) ---------------- */
async function notify(store, env, text) {
  try {
    const [s, sec] = await Promise.all([getSettings(store), store.getSecrets()]);
    if (!sec.tgToken || !s.telegram.chat || env.DEMO) return;
    await fetch(`https://api.telegram.org/bot${sec.tgToken}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: s.telegram.chat, text, parse_mode: "HTML", disable_web_page_preview: true }),
    });
  } catch (e) { console.error("aviso telegram", e); }
}
const esc = (t) => String(t ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
function orderMsg(o, title) {
  const pay = { pix: "Pix", cartao: "Cartão", dinheiro: o.ship.tipo === "retirada" ? "Na retirada" : "Na entrega" }[o.pay];
  return [`<b>${title} · Pedido #${o.num}</b>`, ...o.items.map((l) => `• ${esc(l.name)} – Tam. ${esc(l.s)} – ${l.q} un.`),
    `Total: <b>${brl(o.total)}</b> (${pay})`, `Cliente: ${esc(o.cliente.nome)} · ${esc(o.cliente.tel)}`,
    o.ship.tipo === "retirada" ? "Vai retirar no local" : `Entrega: ${esc(o.ship.end)}`, o.obs ? `Obs.: ${esc(o.obs)}` : ""].filter(Boolean).join("\n");
}

/* ---------------- Mercado Pago ---------------- */
async function mp(token, env, path, init = {}) {
  const r = await fetch((env.MP_API_BASE || MP) + path, {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers || {}) },
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Mercado Pago ${r.status}: ${body.message || JSON.stringify(body).slice(0, 200)}`);
  return body;
}
async function createMpPayment(token, env, origin, order) {
  const notification_url = `${origin}/api/mp/webhook`;
  const description = `Pedido #${order.num} - Patty Sonhos Moda`;
  if (order.pay === "pix") {
    const exp = new Date(Date.now() + 30 * 60e3 - 3 * 3600e3).toISOString().replace("Z", "-03:00"); // horário de Brasília
    const p = await mp(token, env, "/v1/payments", {
      method: "POST",
      headers: { "x-idempotency-key": `pix-${order.num}` },
      body: JSON.stringify({
        transaction_amount: order.total, description, payment_method_id: "pix",
        external_reference: String(order.num), notification_url, date_of_expiration: exp,
        payer: { email: order.cliente.email, first_name: order.cliente.nome.split(" ")[0] },
      }),
    });
    const t = p.point_of_interaction?.transaction_data || {};
    return { type: "pix", mp_id: String(p.id), qr: t.qr_code, qr_base64: t.qr_code_base64, expires: exp };
  }
  const back = `${origin}/?pedido=${order.num}&t=${order.tel4}#acompanhar`;
  const pref = await mp(token, env, "/checkout/preferences", {
    method: "POST",
    body: JSON.stringify({
      items: [{ id: String(order.num), title: description, quantity: 1, unit_price: order.total, currency_id: "BRL" }],
      external_reference: String(order.num), notification_url,
      back_urls: { success: back, pending: back, failure: back }, auto_return: "approved",
      payment_methods: { excluded_payment_types: [{ id: "ticket" }] },
      statement_descriptor: "PATTYSONHOS",
    }),
  });
  return { type: "cartao", url: pref.init_point };
}
async function syncPayment(store, env, token, paymentId, bg) {
  const p = await mp(token, env, `/v1/payments/${encodeURIComponent(paymentId)}`);
  const num = parseInt(p.external_reference, 10);
  if (!num) return;
  const order = await loadOrder(store, num);
  if (!order) return;
  if (p.status === "approved" && order.status === "recebido" && p.transaction_amount + 0.01 >= order.total) {
    const o = await saveStatus(store, order, "pago", { mp_id: String(p.id), pagoEm: Date.now() });
    bg(notify(store, env, orderMsg(o, "💰 Pagamento aprovado")));
  }
}
async function validWebhookSignature(request, env, dataId) {
  if (!env.MP_WEBHOOK_SECRET) return true; // sem segredo: o pagamento é conferido direto na API do MP
  const sig = request.headers.get("x-signature") || "";
  const reqId = request.headers.get("x-request-id") || "";
  const parts = Object.fromEntries(sig.split(",").map((p) => p.trim().split("=")));
  if (!parts.ts || !parts.v1) return false;
  const manifest = `id:${String(dataId).toLowerCase()};request-id:${reqId};ts:${parts.ts};`;
  return safeEqual(await hmacHex(env.MP_WEBHOOK_SECRET, manifest), parts.v1);
}

/* ---------------- painel: login ---------------- */
// A senha pode ser trocada no painel: fica só o "hash" (PBKDF2) no banco, nunca a senha.
// Sem senha trocada vale a ADMIN_PASSWORD do servidor. Trocar a senha desconecta todos os aparelhos.
const ITER = 100000;
const b64 = (u8) => btoa(String.fromCharCode(...u8));
async function pbkdf2(senha, saltB64, iter = ITER) {
  const key = await crypto.subtle.importKey("raw", enc.encode(senha), "PBKDF2", false, ["deriveBits"]);
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  return b64(new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, key, 256)));
}
export function senhaFraca(s) {
  s = String(s || "");
  if (s.length < 10) return "Use pelo menos 10 caracteres.";
  if (!/[a-zA-Z]/.test(s) || !/\d/.test(s)) return "Misture letras e números.";
  if (/^(.)\1+$/.test(s) || /^(1234567890|0123456789|senha|patty)/i.test(s)) return "Essa senha é fácil de adivinhar.";
  return "";
}
const sessKey = (sec, env) => sec.adm ? sec.adm.key : env.ADMIN_PASSWORD;
async function makeToken(sec, env) {
  const exp = Date.now() + 7 * 864e5;
  return `${exp}.${await hmacHex(sessKey(sec, env), "adm:" + exp)}`;
}
async function checkSenha(sec, env, senha) {
  if (sec.adm) return safeEqual(await pbkdf2(senha, sec.adm.salt, sec.adm.iter), sec.adm.hash);
  return !!env.ADMIN_PASSWORD && safeEqual(senha, env.ADMIN_PASSWORD);
}
async function isAdmin(request, env, sec) {
  const k = sessKey(sec, env);
  if (!k) return false;
  const [exp, sig] = (request.headers.get("authorization") || "").replace(/^Bearer /, "").split(".");
  if (!exp || !sig || +exp < Date.now()) return false;
  return safeEqual(await hmacHex(k, "adm:" + exp), sig);
}

/* ---------------- privacidade (LGPD) ---------------- */
// Apaga os dados pessoais de um pedido: fica só o primeiro nome, as peças e os valores.
function anonimizar(o) {
  return { ...o, cliente: { nome: String(o.cliente?.nome || "").split(" ")[0], tel: "", email: "" },
    ship: { ...o.ship, end: o.ship?.tipo === "entrega" ? "(dados apagados)" : "" }, obs: "", nota: "", anon: Date.now() };
}
async function salvarAnon(store, o) {
  const { num, status, created, total, pay, mp_id, ...data } = anonimizar(o);
  await store.updateOrder(num, { status, data: JSON.stringify(data), mp_id: null });
}
// Roda todo dia (cron): apaga os dados pessoais dos pedidos mais antigos que o prazo da loja.
export async function limparDadosAntigos(store, now = Date.now()) {
  const s = await getSettings(store);
  const meses = Math.max(1, +s.guardarDados || 12);
  const rows = await store.oldOrders(now - meses * 30.44 * 864e5);
  for (const r of rows) await salvarAnon(store, parseOrder(r));
  return rows.length;
}
// Planilha (CSV com ; para abrir certinho no Excel em português)
function csvPedidos(rows) {
  const q = (v) => { v = String(v ?? ""); return /[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const brl = (n) => (Math.round((+n || 0) * 100) / 100).toFixed(2).replace(".", ",");
  const dt = (t) => t ? new Date(t - 3 * 3600e3).toISOString().slice(0, 16).replace("T", " ") : "";
  const head = ["Pedido", "Data", "Status", "Cliente", "WhatsApp", "E-mail", "Pagamento", "Entrega", "Endereço", "Peças", "Subtotal", "Desconto", "Cupom", "Frete", "Total", "Rastreio", "Observações", "Nota da loja"];
  const lines = rows.map(parseOrder).map((o) => [o.num, dt(o.created), o.status, o.cliente?.nome, o.cliente?.tel, o.cliente?.email, o.pay,
    o.ship?.tipo, o.ship?.end, (o.items || []).map((l) => `${l.q}x ${l.name} (${l.s})`).join(" | "),
    brl(o.sub), brl(o.desc), o.cupom || "", brl(o.frete), brl(o.total), o.rastreio, o.obs, o.nota].map(q).join(";"));
  return "\ufeff" + [head.join(";"), ...lines].join("\r\n");
}

/* ---------------- rotas ---------------- */
export async function handleApi(request, env, store, bg = (p) => p) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  const body = ["POST", "PUT", "PATCH"].includes(method) ? await request.json().catch(() => ({})) : {};
  let m;

  // Fotos enviadas pelo painel
  m = pathname.match(/^\/api\/img\/([a-z0-9]+)$/);
  if (m && method === "GET") {
    const img = await store.getImage(m[1]);
    if (!img) return new Response("não encontrada", { status: 404 });
    const bin = img.body || Uint8Array.from(atob(img.b64), (c) => c.charCodeAt(0));
    return new Response(bin, { headers: { "content-type": img.type, "cache-control": "public, max-age=31536000, immutable" } });
  }

  // Catálogo público
  if (pathname === "/api/catalog" && method === "GET") {
    const [catalog, s, sec] = await Promise.all([getCatalog(store), getSettings(store), store.getSecrets()]);
    const modes = payModes(s, sec, env);
    return json({ modo: modes.teste ? "teste" : "producao", demo: !!env.DEMO, cats: CATS, products: catalog.map(({ base, sort, ...p }) => p), settings: publicSettings(s, modes) });
  }

  // Validar cupom
  if (pathname === "/api/cupom" && method === "POST") {
    const s = await getSettings(store);
    return json(findCoupon(s, body.code, body.sub == null ? null : +body.sub));
  }

  // Criar pedido
  if (pathname === "/api/orders" && method === "POST") {
    const [catalog, s, sec] = await Promise.all([getCatalog(store), getSettings(store), store.getSecrets()]);
    const modes = payModes(s, sec, env);
    const nome = str(body.nome, 80), tel = digits(body.tel).slice(0, 13), email = str(body.email, 120);
    const ship = body.ship === "retirada" ? "retirada" : body.ship === "entrega" ? "entrega" : null;
    const pay = ["pix", "cartao", "dinheiro"].includes(body.pay) ? body.pay : null;
    if (!nome || tel.length < 10 || !ship || !pay) return fail("Preencha nome, WhatsApp, entrega e pagamento.");
    if (pay === "dinheiro" && !s.aceitaNaEntrega) return fail("Pagamento na entrega não está disponível.");
    if (pay === "cartao" && !modes.cartao) return fail("Pagamento com cartão não está disponível. Escolha Pix.");
    if (pay === "pix" && modes.pix === "mp" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail("Para pagar no Pix, informe um e-mail válido.");
    let end = "";
    if (ship === "entrega") {
      const a = body.end || {};
      const [rua, n, bairro, cidade] = [str(a.rua, 120), str(a.num, 20), str(a.bairro, 80), str(a.cidade, 80)];
      if (!rua || !n || !bairro || !cidade) return fail("Preencha o endereço de entrega.");
      const comp = str(a.comp, 80), cep = digits(a.cep).slice(0, 8);
      end = `${rua}, ${n}${comp ? " – " + comp : ""} – ${bairro} – ${cidade}${cep ? " – CEP " + cep.replace(/(\d{5})(\d{3})/, "$1-$2") : ""}`;
    }
    let q;
    try { q = quote(catalog, s, body.items, ship, body.cupom); } catch (e) { return fail(e.message); }

    const created = Date.now(), tel4 = tel.slice(-4);
    const data = { items: q.lines, sub: q.sub, desc: q.desc, cupom: q.cupom, frete: q.frete,
      cliente: { nome, tel, email }, ship: { tipo: ship, end }, obs: str(body.obs, 400), rastreio: "", hist: [{ s: "recebido", t: created }] };
    const num = await store.insertOrder({ created, status: "recebido", tel4, pay, total: q.total, data: JSON.stringify(data) });
    const order = { ...data, num, created, status: "recebido", total: q.total, pay, tel4 };

    let payment = { type: pay === "dinheiro" ? "dinheiro" : "teste" };
    const via = pay === "pix" ? modes.pix : pay === "cartao" ? modes.cartao : null;
    if (via === "chave") {
      const qr = pixPayload({ chave: s.pix.chave, nome: s.pix.nome, cidade: s.pix.cidade, valor: q.total, txid: `PATTY${num}` });
      await store.updateOrder(num, { status: "recebido", data: JSON.stringify({ ...data, pix: { qr, chave: true } }), mp_id: null });
      payment = { type: "pixchave", qr };
    } else if (via === "mp") {
      try {
        payment = await createMpPayment(mpToken(sec, env), env, url.origin, order);
        if (payment.type === "pix") {
          const pix = { qr: payment.qr, qr_base64: payment.qr_base64, expires: payment.expires };
          await store.updateOrder(num, { status: "recebido", data: JSON.stringify({ ...data, pix }), mp_id: payment.mp_id });
        }
      } catch (e) {
        console.error(e);
        payment = { type: "erro", msg: "Não conseguimos gerar o pagamento agora. Fale com a loja pelo WhatsApp para concluir." };
      }
    }
    if (!modes.teste) bg(notify(store, env, orderMsg(order, "🛍️ Novo pedido")));
    return json({ num, tel4, total: q.total, payment });
  }

  // Acompanhar pedido (número + 4 últimos dígitos do telefone)
  m = pathname.match(/^\/api\/orders\/(\d+)$/);
  if (m && method === "GET") {
    const o = await loadOrder(store, +m[1]);
    if (!o || o.cliente.tel.slice(-4) !== digits(url.searchParams.get("t"))) return fail("Pedido não encontrado.", 404);
    return json(publicOrder(o));
  }

  // Modo de teste: simular pagamento aprovado (só sem nenhuma forma de pagamento real configurada)
  m = pathname.match(/^\/api\/orders\/(\d+)\/simular$/);
  if (m && method === "POST") {
    const [s, sec] = await Promise.all([getSettings(store), store.getSecrets()]);
    if (!payModes(s, sec, env).teste) return fail("Disponível só no modo de teste.", 403);
    const o = await loadOrder(store, +m[1]);
    if (!o || o.cliente.tel.slice(-4) !== digits(body.t)) return fail("Pedido não encontrado.", 404);
    if (o.status === "recebido") await saveStatus(store, o, "pago", { pagoEm: Date.now(), simulado: true });
    return json({ ok: true });
  }

  // Aviso de pagamento do Mercado Pago
  if (pathname === "/api/mp/webhook" && method === "POST") {
    const token = mpToken(await store.getSecrets(), env);
    const id = url.searchParams.get("data.id") || body?.data?.id || (url.searchParams.get("topic") === "payment" ? url.searchParams.get("id") : null);
    const type = url.searchParams.get("type") || body?.type || url.searchParams.get("topic");
    if (!id || type !== "payment" || !token) return json({ ok: true });
    if (!(await validWebhookSignature(request, env, id))) return fail("assinatura inválida", 401);
    try { await syncPayment(store, env, token, id, bg); } catch (e) { console.error(e); return fail("erro", 500); }
    return json({ ok: true });
  }

  /* ----- painel ----- */
  if (pathname === "/api/admin/login" && method === "POST") {
    const sec = await store.getSecrets();
    if (!sec.adm && !env.ADMIN_PASSWORD) return fail("Defina a senha do painel (ADMIN_PASSWORD) no servidor.", 503);
    await new Promise((r) => setTimeout(r, env.DEMO ? 0 : 400)); // freia tentativas em sequência
    // 5 senhas erradas seguidas: o painel trava por 15 minutos
    const lock = sec.lock || { n: 0, ate: 0 };
    if (lock.ate > Date.now()) return fail(`Muitas tentativas erradas. Tente de novo em ${Math.ceil((lock.ate - Date.now()) / 60e3)} min.`, 429);
    const senha = str(body.senha, 200);
    if (!(await checkSenha(sec, env, senha))) {
      lock.n = (lock.n || 0) + 1; if (lock.n >= 5) { lock.ate = Date.now() + 15 * 60e3; lock.n = 0; }
      sec.lock = lock; await store.putSecrets(sec);
      return fail("Senha incorreta.", 401);
    }
    if (sec.lock) { delete sec.lock; await store.putSecrets(sec); }
    return json({ token: await makeToken(sec, env), fraca: !!senhaFraca(senha) });
  }
  if (!pathname.startsWith("/api/admin/")) return fail("Não encontrado.", 404);
  if (!(await isAdmin(request, env, await store.getSecrets()))) return fail("Entre no painel novamente.", 401);

  // Trocar a senha do painel
  if (pathname === "/api/admin/senha" && method === "POST") {
    const sec = await store.getSecrets();
    if (!(await checkSenha(sec, env, str(body.atual, 200)))) return fail("A senha atual não confere.");
    const nova = str(body.nova, 200), e = senhaFraca(nova);
    if (e) return fail(e);
    if (env.DEMO) return fail("Na demonstração a senha não pode ser trocada.");
    const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
    sec.adm = { salt, iter: ITER, hash: await pbkdf2(nova, salt), key: b64(crypto.getRandomValues(new Uint8Array(32))) };
    delete sec.lock;
    await store.putSecrets(sec);
    return json({ token: await makeToken(sec, env) });
  }

  // Planilha com todos os pedidos
  if (pathname === "/api/admin/planilha" && method === "GET") {
    const rows = await store.allOrders();
    const dia = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
    return new Response(csvPedidos(rows), { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store",
      "content-disposition": `attachment; filename="pedidos-patty-sonhos-${dia}.csv"` } });
  }

  // Apagar os dados de um cliente (pedido da própria pessoa, LGPD): todos os pedidos com esse WhatsApp
  if (pathname === "/api/admin/apagar-cliente" && method === "POST") {
    const tel = digits(body.tel);
    if (tel.length < 10) return fail("Informe o WhatsApp com DDD.");
    const rows = (await store.ordersByTel(tel)).map(parseOrder).filter((o) => !o.anon);
    for (const o of rows) await salvarAnon(store, o);
    return json({ ok: true, pedidos: rows.map((o) => o.num) });
  }

  // Pedidos
  if (pathname === "/api/admin/orders" && method === "GET") {
    const st = url.searchParams.get("status");
    const rows = await store.listOrders(st && ALL_STATUS.includes(st) ? st : null);
    const start = new Date(); start.setUTCHours(3, 0, 0, 0); if (start > new Date()) start.setUTCDate(start.getUTCDate() - 1); // meia-noite de Brasília
    const month = new Date(Date.UTC(new Date(Date.now() - 3 * 3600e3).getUTCFullYear(), new Date(Date.now() - 3 * 3600e3).getUTCMonth(), 1, 3));
    return json({ orders: rows.map(parseOrder), kpis: await store.kpis(start.getTime(), month.getTime()) });
  }
  m = pathname.match(/^\/api\/admin\/orders\/(\d+)$/);
  if (m && method === "PATCH") {
    const o = await loadOrder(store, +m[1]);
    if (!o) return fail("Pedido não encontrado.", 404);
    if (body.apagarDados) { await salvarAnon(store, o); return json(await loadOrder(store, o.num)); }
    const status = ALL_STATUS.includes(body.status) ? body.status : o.status;
    const extra = {};
    if (body.rastreio !== undefined) extra.rastreio = str(body.rastreio, 60);
    if (body.nota !== undefined) extra.nota = str(body.nota, 400);
    if (status === "pago" && o.status === "recebido") extra.pagoEm = Date.now();
    return json(await saveStatus(store, o, status, extra));
  }

  // Produtos
  if (pathname === "/api/admin/products" && method === "POST") {
    let p; try { p = cleanProduct(body); } catch (e) { return fail(e.message); }
    const id = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    await store.putProduct(id, { ...p, sort: p.sort ?? Date.now() / 1e6 + 1e6 });
    return json({ id, ...p });
  }
  m = pathname.match(/^\/api\/admin\/products\/([a-z0-9-]+)$/);
  if (m && (method === "PUT" || method === "DELETE")) {
    const id = m[1], isBase = PRODUCTS.some((x) => x.id === id);
    const cur = (await getCatalog(store)).find((x) => x.id === id);
    if (!cur) return fail("Produto não encontrado.", 404);
    if (method === "DELETE") {
      if (isBase) await store.putProduct(id, { deleted: true }); else await store.deleteProduct(id);
      return json({ ok: true });
    }
    // edição rápida (preço, esgotados, no site) ou completa
    const merged = { ...cur, ...body };
    let p; try { p = cleanProduct(merged); } catch (e) { return fail(e.message); }
    await store.putProduct(id, { ...p, sort: cur.sort });
    return json({ id, ...p });
  }
  if (pathname === "/api/admin/upload" && method === "POST") {
    const mt = String(body.data || "").match(/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/);
    if (!mt) return fail("Foto inválida.");
    if (mt[2].length > 1.4e6) return fail("Foto grande demais. Tente outra.");
    if (env.DEMO) return json({ url: body.data }); // na demonstração a foto fica no próprio aparelho
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    await store.putImage(id, mt[1], mt[2]);
    return json({ url: `api/img/${id}` });
  }

  // Configurações
  if (pathname === "/api/admin/settings" && method === "GET") {
    const [s, sec, uses] = await Promise.all([getSettings(store), store.getSecrets(), store.couponUses()]);
    const modes = payModes(s, sec, env);
    return json({ ...s, uses, modes, mpConectado: !!mpToken(sec, env), mpViaServidor: !!env.MP_ACCESS_TOKEN, tgConectado: !!(sec.tgToken && s.telegram.chat), demo: !!env.DEMO,
      senhaTrocada: !!sec.adm, r2: !!env.FOTOS });
  }
  if (pathname === "/api/admin/settings" && method === "PUT") {
    const s = await getSettings(store);
    const has = (k) => body[k] !== undefined;
    try {
      if (has("whatsapp")) s.whatsapp = digits(body.whatsapp).slice(0, 15);
      if (has("instagram")) s.instagram = str(body.instagram, 40).replace("@", "");
      if (has("frete")) s.frete = Math.max(0, round2(+body.frete || 0));
      if (has("freteGratis")) s.freteGratis = Math.max(0, round2(+body.freteGratis || 0));
      if (has("retirada")) s.retirada = str(body.retirada, 300);
      if (has("aceitaNaEntrega")) s.aceitaNaEntrega = !!body.aceitaNaEntrega;
      if (has("cartao")) s.cartao = !!body.cartao;
      if (has("guardarDados")) s.guardarDados = [6, 12, 24, 36].includes(+body.guardarDados) ? +body.guardarDados : 12;
      if (has("avisos")) s.avisos = (Array.isArray(body.avisos) ? body.avisos : []).map((a) => str(a, 80)).filter(Boolean).slice(0, 4);
      if (has("cupons")) {
        const list = (Array.isArray(body.cupons) ? body.cupons : []).slice(0, 100).map(cleanCoupon);
        const dup = list.find((c, i) => list.findIndex((x) => x.code === c.code) !== i);
        if (dup) throw new Error(`O cupom ${dup.code} está repetido.`);
        s.cupons = list;
      }
      if (has("pix")) {
        const p = body.pix || {};
        const tipo = str(p.tipo, 12), chave = p.chave ? normPixKey(tipo, p.chave) : "";
        if (chave) { const e = checkPixKey(tipo, chave); if (e) throw new Error(e); }
        const nome = str(p.nome, 25), cidade = str(p.cidade, 15);
        if (chave && (!nome || !cidade)) throw new Error("Informe o nome e a cidade de quem recebe o Pix.");
        s.pix = { modo: p.modo === "chave" ? "chave" : "mp", tipo, chave, nome, cidade };
      }
    } catch (e) { return fail(e.message); }
    await store.putSettings(s);
    return json(s);
  }
  // Teste de Pix na chave da loja (para conferir no app do banco)
  if (pathname === "/api/admin/pix-teste" && method === "POST") {
    const s = await getSettings(store);
    if (!s.pix.chave) return fail("Salve a chave Pix primeiro.");
    return json({ qr: pixPayload({ chave: s.pix.chave, nome: s.pix.nome, cidade: s.pix.cidade, valor: round2(Math.max(0.01, +body.valor || 0.01)), txid: "TESTE" }) });
  }
  // Conectar / desconectar o Mercado Pago
  if (pathname === "/api/admin/mp" && method === "POST") {
    const sec = await store.getSecrets(), s = await getSettings(store);
    const token = str(body.token, 200);
    if (!token) { delete sec.mpToken; s.mpConta = null; await store.putSecrets(sec); await store.putSettings(s); return json({ ok: true, conectado: false }); }
    if (env.DEMO) return fail("Na demonstração não dá para conectar contas reais. Isso funciona na loja publicada.");
    if (!/^(APP_USR|TEST)-[\w-]{20,}$/.test(token)) return fail("Esse não parece um Access Token do Mercado Pago. Ele começa com APP_USR-.");
    let me; try { me = await mp(token, env, "/users/me"); } catch (e) { return fail("O Mercado Pago recusou esse token. Confira se copiou o Access Token de produção inteiro."); }
    sec.mpToken = token; s.mpConta = { nome: str(me.nickname || me.first_name, 60), email: str(me.email, 120), teste: token.startsWith("TEST-") };
    await store.putSecrets(sec); await store.putSettings(s);
    return json({ ok: true, conectado: true, conta: s.mpConta });
  }
  // Avisos de pedido no Telegram
  if (pathname === "/api/admin/telegram" && method === "POST") {
    const sec = await store.getSecrets(), s = await getSettings(store);
    if (body.acao === "desligar") { delete sec.tgToken; s.telegram = { chat: "", nome: "" }; await store.putSecrets(sec); await store.putSettings(s); return json({ ok: true }); }
    if (env.DEMO) return fail("Na demonstração não dá para conectar o Telegram. Isso funciona na loja publicada.");
    const token = str(body.token, 100) || sec.tgToken;
    if (!/^\d+:[\w-]{30,}$/.test(token || "")) return fail("Cole o token que o BotFather enviou (ex.: 123456789:AAH...).");
    const tg = async (method, payload) => (await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload || {}) })).json();
    const me = await tg("getMe");
    if (!me.ok) return fail("O Telegram recusou esse token. Copie de novo a mensagem do BotFather.");
    const up = await tg("getUpdates", { limit: 50 });
    const msg = (up.result || []).map((u) => u.message || u.channel_post).filter(Boolean).pop();
    if (!msg) return fail(`Quase lá! Abra o Telegram, procure @${me.result.username}, toque em “Começar” e mande um “oi”. Depois clique em Conectar de novo.`);
    sec.tgToken = token; s.telegram = { chat: String(msg.chat.id), nome: str(msg.chat.first_name || msg.chat.title, 60) };
    await store.putSecrets(sec); await store.putSettings(s);
    await tg("sendMessage", { chat_id: s.telegram.chat, text: "✅ Pronto! A partir de agora os novos pedidos da Patty Sonhos Moda chegam aqui." });
    return json({ ok: true, nome: s.telegram.nome });
  }
  return fail("Não encontrado.", 404);
}
