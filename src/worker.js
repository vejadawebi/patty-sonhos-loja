// Servidor da loja Patty Sonhos Moda (Cloudflare Worker + D1 + Mercado Pago)
import { PRODUCTS, CATS, DEFAULT_SETTINGS } from "./catalog.js";

const MP = "https://api.mercadopago.com";
const STATUS = ["recebido", "pago", "separando", "enviado", "entregue"];
const ALL_STATUS = [...STATUS, "cancelado"];

/* ---------------- utilidades ---------------- */
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (msg, status = 400) => json({ error: msg }, status);
const str = (v, max = 200) => String(v ?? "").trim().slice(0, max);
const digits = (v) => String(v ?? "").replace(/\D/g, "");
const round2 = (n) => Math.round(n * 100) / 100;
const enc = new TextEncoder();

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

/* ---------------- dados ---------------- */
async function getSettings(env) {
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k='cfg'").first();
  return { ...DEFAULT_SETTINGS, ...(row ? JSON.parse(row.v) : {}) };
}
async function getCatalog(env) {
  const { results } = await env.DB.prepare("SELECT id, price, active, off FROM products").all();
  const over = Object.fromEntries(results.map((r) => [r.id, r]));
  return PRODUCTS.map((p) => {
    const o = over[p.id] || {};
    return { ...p, price: o.price ?? p.price, active: o.active == null ? true : !!o.active, off: o.off ? JSON.parse(o.off) : [] };
  });
}
const parseOrder = (row) => row && { ...JSON.parse(row.data), num: row.num, status: row.status, created: row.created, total: row.total, pay: row.pay };

async function loadOrder(env, num) {
  return parseOrder(await env.DB.prepare("SELECT * FROM orders WHERE num=?").bind(num).first());
}
async function saveStatus(env, order, status, extra = {}) {
  const hist = (order.hist || []).filter((h) => {
    const i = STATUS.indexOf(h.s);
    return status === "cancelado" ? h.s !== "cancelado" : i >= 0 && i <= STATUS.indexOf(status);
  });
  const now = Date.now();
  if (status === "cancelado") hist.push({ s: "cancelado", t: now });
  else for (const s of STATUS.slice(0, STATUS.indexOf(status) + 1)) if (!hist.some((h) => h.s === s)) hist.push({ s, t: now });
  const { num, status: _s, created, total, pay, ...rest } = order;
  const data = { ...rest, ...extra, hist };
  await env.DB.prepare("UPDATE orders SET status=?, data=?, mp_id=COALESCE(?, mp_id) WHERE num=?")
    .bind(status, JSON.stringify(data), extra.mp_id ?? null, num).run();
  return { ...order, ...data, status };
}
// Visão pública do pedido (para a cliente acompanhar): sem telefone nem e-mail completos.
const publicOrder = (o) => ({
  num: o.num, created: o.created, status: o.status, pay: o.pay, total: o.total, sub: o.sub, desc: o.desc, cupom: o.cupom, frete: o.frete,
  items: o.items, ship: o.ship, hist: o.hist, rastreio: o.rastreio || "", nome: o.cliente.nome, obs: o.obs || "", pix: o.status === "recebido" ? o.pix : undefined,
});

/* ---------------- Mercado Pago ---------------- */
async function mp(env, path, init = {}) {
  const r = await fetch((env.MP_API_BASE || MP) + path, {
    ...init,
    headers: { authorization: `Bearer ${env.MP_ACCESS_TOKEN}`, "content-type": "application/json", ...(init.headers || {}) },
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Mercado Pago ${r.status}: ${body.message || JSON.stringify(body).slice(0, 200)}`);
  return body;
}
async function createPayment(env, origin, order) {
  const notification_url = `${origin}/api/mp/webhook`;
  const description = `Pedido #${order.num} - Patty Sonhos Moda`;
  if (order.pay === "pix") {
    const exp = new Date(Date.now() + 30 * 60e3 - 3 * 3600e3).toISOString().replace("Z", "-03:00"); // horário de Brasília
    const p = await mp(env, "/v1/payments", {
      method: "POST",
      headers: { "x-idempotency-key": `pix-${order.num}` },
      body: JSON.stringify({
        transaction_amount: order.total, description, payment_method_id: "pix",
        external_reference: String(order.num), notification_url, date_of_expiration: exp,
        payer: { email: order.cliente.email, first_name: order.cliente.nome.split(" ")[0] },
      }),
    });
    const t = p.point_of_interaction?.transaction_data || {};
    return { type: "pix", mp_id: String(p.id), qr: t.qr_code, qr_base64: t.qr_code_base64, ticket_url: t.ticket_url, expires: exp };
  }
  const back = `${origin}/?pedido=${order.num}&t=${order.tel4}#acompanhar`;
  const pref = await mp(env, "/checkout/preferences", {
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
// Confere no Mercado Pago o pagamento avisado e atualiza o pedido.
async function syncPayment(env, paymentId) {
  const p = await mp(env, `/v1/payments/${encodeURIComponent(paymentId)}`);
  const num = parseInt(p.external_reference, 10);
  if (!num) return;
  const order = await loadOrder(env, num);
  if (!order) return;
  if (p.status === "approved" && order.status === "recebido" && p.transaction_amount + 0.01 >= order.total)
    await saveStatus(env, order, "pago", { mp_id: String(p.id), pagoEm: Date.now() });
}
async function validWebhookSignature(request, env, dataId) {
  if (!env.MP_WEBHOOK_SECRET) return true; // sem segredo configurado: o pagamento é conferido direto na API do MP
  const sig = request.headers.get("x-signature") || "";
  const reqId = request.headers.get("x-request-id") || "";
  const parts = Object.fromEntries(sig.split(",").map((p) => p.trim().split("=")));
  if (!parts.ts || !parts.v1) return false;
  const manifest = `id:${String(dataId).toLowerCase()};request-id:${reqId};ts:${parts.ts};`;
  return safeEqual(await hmacHex(env.MP_WEBHOOK_SECRET, manifest), parts.v1);
}

/* ---------------- painel: login ---------------- */
async function makeToken(env) {
  const exp = Date.now() + 7 * 864e5;
  return `${exp}.${await hmacHex(env.ADMIN_PASSWORD, "adm:" + exp)}`;
}
async function isAdmin(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const [exp, sig] = (request.headers.get("authorization") || "").replace(/^Bearer /, "").split(".");
  if (!exp || !sig || +exp < Date.now()) return false;
  return safeEqual(await hmacHex(env.ADMIN_PASSWORD, "adm:" + exp), sig);
}

/* ---------------- pedido: preços calculados no servidor ---------------- */
function quote(catalog, settings, items, ship, cupom) {
  const byId = Object.fromEntries(catalog.map((p) => [p.id, p]));
  if (!Array.isArray(items) || !items.length || items.length > 40) throw new Error("Sacola vazia ou grande demais.");
  const lines = items.map((it) => {
    const p = byId[it.id];
    const q = parseInt(it.q, 10);
    if (!p || !p.active) throw new Error("Um dos produtos não está mais disponível.");
    if (!p.sizes.includes(it.s) || p.off.includes(it.s)) throw new Error(`${p.name}: tamanho ${it.s} esgotado.`);
    if (!(q >= 1 && q <= 20)) throw new Error("Quantidade inválida.");
    return { id: p.id, name: p.name, s: it.s, q, price: p.price };
  });
  const sub = round2(lines.reduce((a, l) => a + l.price * l.q, 0));
  const code = str(cupom, 30).toUpperCase();
  const pct = code && settings.cupons?.[code] ? +settings.cupons[code] : 0;
  const desc = round2(sub * pct / 100);
  const frete = ship === "entrega" ? (settings.freteGratis > 0 && sub - desc >= settings.freteGratis ? 0 : +settings.frete || 0) : 0;
  return { lines, sub, desc, cupom: pct ? code : null, frete, total: round2(sub - desc + frete) };
}

/* ---------------- rotas ---------------- */
async function api(request, env, url) {
  const { pathname } = url;
  const method = request.method;
  const body = method === "POST" || method === "PUT" || method === "PATCH" ? await request.json().catch(() => ({})) : {};
  const testMode = !env.MP_ACCESS_TOKEN;

  // Catálogo público
  if (pathname === "/api/catalog" && method === "GET") {
    const [catalog, s] = await Promise.all([getCatalog(env), getSettings(env)]);
    return json({
      modo: testMode ? "teste" : "producao", cats: CATS, products: catalog,
      settings: { whatsapp: s.whatsapp, instagram: s.instagram, frete: s.frete, freteGratis: s.freteGratis, retirada: s.retirada, aceitaNaEntrega: s.aceitaNaEntrega },
    });
  }

  // Validar cupom
  if (pathname === "/api/cupom" && method === "POST") {
    const s = await getSettings(env);
    const code = str(body.code, 30).toUpperCase();
    return s.cupons?.[code] ? json({ ok: true, code, pct: +s.cupons[code] }) : json({ ok: false });
  }

  // Criar pedido
  if (pathname === "/api/orders" && method === "POST") {
    const [catalog, s] = await Promise.all([getCatalog(env), getSettings(env)]);
    const nome = str(body.nome, 80), tel = digits(body.tel).slice(0, 13), email = str(body.email, 120);
    const ship = body.ship === "retirada" ? "retirada" : body.ship === "entrega" ? "entrega" : null;
    const pay = ["pix", "cartao", "dinheiro"].includes(body.pay) ? body.pay : null;
    if (!nome || tel.length < 10 || !ship || !pay) return fail("Preencha nome, WhatsApp, entrega e pagamento.");
    if (pay === "dinheiro" && !s.aceitaNaEntrega) return fail("Pagamento na entrega não está disponível.");
    if (pay === "pix" && !testMode && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail("Para pagar no Pix, informe um e-mail válido.");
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
    const row = await env.DB.prepare(
      "INSERT INTO orders (num, created, status, tel4, pay, total, data) SELECT COALESCE(MAX(num),1000)+1, ?, 'recebido', ?, ?, ?, ? FROM orders RETURNING num")
      .bind(created, tel4, pay, q.total, JSON.stringify(data)).first();
    const order = { ...data, num: row.num, created, status: "recebido", total: q.total, pay, tel4 };

    let payment = { type: pay === "dinheiro" ? "dinheiro" : "teste" };
    if (pay !== "dinheiro" && !testMode) {
      try {
        payment = await createPayment(env, url.origin, order);
        if (payment.type === "pix") {
          const pix = { qr: payment.qr, qr_base64: payment.qr_base64, expires: payment.expires };
          await env.DB.prepare("UPDATE orders SET mp_id=?, data=? WHERE num=?")
            .bind(payment.mp_id, JSON.stringify({ ...data, pix }), order.num).run();
        }
      } catch (e) {
        console.error(e);
        return json({ num: order.num, tel4, total: q.total, payment: { type: "erro", msg: "Não conseguimos gerar o pagamento agora. Fale com a loja pelo WhatsApp para concluir." } });
      }
    }
    return json({ num: order.num, tel4, total: q.total, payment });
  }

  // Acompanhar pedido (número + 4 últimos dígitos do telefone)
  let m = pathname.match(/^\/api\/orders\/(\d+)$/);
  if (m && method === "GET") {
    const o = await loadOrder(env, +m[1]);
    if (!o || o.cliente.tel.slice(-4) !== digits(url.searchParams.get("t"))) return fail("Pedido não encontrado.", 404);
    return json(publicOrder(o));
  }

  // Modo de teste: simular pagamento aprovado (só funciona sem token do Mercado Pago)
  m = pathname.match(/^\/api\/orders\/(\d+)\/simular$/);
  if (m && method === "POST") {
    if (!testMode) return fail("Disponível só no modo de teste.", 403);
    const o = await loadOrder(env, +m[1]);
    if (!o || o.cliente.tel.slice(-4) !== digits(body.t)) return fail("Pedido não encontrado.", 404);
    if (o.status === "recebido") await saveStatus(env, o, "pago", { pagoEm: Date.now(), simulado: true });
    return json({ ok: true });
  }

  // Aviso de pagamento do Mercado Pago
  if (pathname === "/api/mp/webhook" && method === "POST") {
    const id = url.searchParams.get("data.id") || body?.data?.id || (url.searchParams.get("topic") === "payment" ? url.searchParams.get("id") : null);
    const type = url.searchParams.get("type") || body?.type || url.searchParams.get("topic");
    if (!id || type !== "payment" || testMode) return json({ ok: true });
    if (!(await validWebhookSignature(request, env, id))) return fail("assinatura inválida", 401);
    try { await syncPayment(env, id); } catch (e) { console.error(e); return fail("erro", 500); }
    return json({ ok: true });
  }

  /* ----- painel ----- */
  if (pathname === "/api/admin/login" && method === "POST") {
    if (!env.ADMIN_PASSWORD) return fail("Defina a senha do painel (ADMIN_PASSWORD) no servidor.", 503);
    await new Promise((r) => setTimeout(r, 400)); // freia tentativas em sequência
    if (!safeEqual(str(body.senha, 200), env.ADMIN_PASSWORD)) return fail("Senha incorreta.", 401);
    return json({ token: await makeToken(env) });
  }
  if (pathname.startsWith("/api/admin/")) {
    if (!(await isAdmin(request, env))) return fail("Entre no painel novamente.", 401);

    if (pathname === "/api/admin/orders" && method === "GET") {
      const st = url.searchParams.get("status");
      const stmt = st && ALL_STATUS.includes(st)
        ? env.DB.prepare("SELECT * FROM orders WHERE status=? ORDER BY num DESC LIMIT 300").bind(st)
        : env.DB.prepare("SELECT * FROM orders ORDER BY num DESC LIMIT 300");
      const { results } = await stmt.all();
      const start = new Date(); start.setUTCHours(3, 0, 0, 0); if (start > new Date()) start.setUTCDate(start.getUTCDate() - 1); // meia-noite de Brasília
      const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1, 3));
      const k = await env.DB.prepare(`SELECT
        SUM(created>=?) AS hoje, SUM(status='recebido') AS aguardando, SUM(status IN ('pago','separando')) AS separar,
        SUM(CASE WHEN created>=? AND status NOT IN ('recebido','cancelado') THEN total ELSE 0 END) AS mes FROM orders`)
        .bind(start.getTime(), month.getTime()).first();
      return json({ orders: results.map(parseOrder), kpis: k });
    }
    m = pathname.match(/^\/api\/admin\/orders\/(\d+)$/);
    if (m && method === "PATCH") {
      const o = await loadOrder(env, +m[1]);
      if (!o) return fail("Pedido não encontrado.", 404);
      const status = ALL_STATUS.includes(body.status) ? body.status : o.status;
      const extra = {};
      if (body.rastreio !== undefined) extra.rastreio = str(body.rastreio, 60);
      return json(await saveStatus(env, o, status, extra));
    }
    m = pathname.match(/^\/api\/admin\/products\/([a-z0-9-]+)$/);
    if (m && method === "PUT") {
      const p = PRODUCTS.find((x) => x.id === m[1]);
      if (!p) return fail("Produto não encontrado.", 404);
      const price = Math.max(0, Math.min(10000, +body.price || 0));
      const off = (Array.isArray(body.off) ? body.off : []).filter((s) => p.sizes.includes(s));
      await env.DB.prepare("INSERT INTO products (id, price, active, off) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET price=excluded.price, active=excluded.active, off=excluded.off")
        .bind(p.id, round2(price), body.active ? 1 : 0, JSON.stringify(off)).run();
      return json({ ok: true });
    }
    if (pathname === "/api/admin/settings" && method === "GET") return json(await getSettings(env));
    if (pathname === "/api/admin/settings" && method === "PUT") {
      const cupons = {};
      for (const [c, v] of Object.entries(body.cupons || {})) { const code = str(c, 30).toUpperCase().replace(/\s/g, ""); const pct = Math.round(+v); if (code && pct > 0 && pct <= 90) cupons[code] = pct; }
      const s = {
        whatsapp: digits(body.whatsapp).slice(0, 15), instagram: str(body.instagram, 40).replace("@", ""),
        frete: Math.max(0, +body.frete || 0), freteGratis: Math.max(0, +body.freteGratis || 0),
        retirada: str(body.retirada, 300), cupons, aceitaNaEntrega: !!body.aceitaNaEntrega,
      };
      await env.DB.prepare("INSERT INTO settings (k, v) VALUES ('cfg', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(JSON.stringify(s)).run();
      return json(s);
    }
  }
  return fail("Não encontrado.", 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await api(request, env, url); }
      catch (e) { console.error(e); return fail("Erro no servidor. Tente de novo.", 500); }
    }
    return env.ASSETS.fetch(request);
  },
};
