// Servidor da loja Patty Sonhos Moda (Cloudflare Worker + banco D1 + Mercado Pago)
import { handleApi, limparDadosAntigos } from "./app.js";

// Onde a loja guarda os dados: banco D1 da Cloudflare (fotos no R2, quando ligado)
function d1Store(DB, FOTOS) {
  const getKV = async (k) => { const r = await DB.prepare("SELECT v FROM settings WHERE k=?").bind(k).first(); return r ? JSON.parse(r.v) : null; };
  const putKV = (k, v) => DB.prepare("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, JSON.stringify(v)).run();
  return {
    getSettings: () => getKV("cfg"),
    putSettings: (s) => putKV("cfg", s),
    getSecrets: async () => (await getKV("sec")) || {},
    putSecrets: (s) => putKV("sec", s),
    productRows: async () => (await DB.prepare("SELECT id, data FROM products").all()).results,
    putProduct: (id, data) => DB.prepare("INSERT INTO products (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data").bind(id, JSON.stringify(data)).run(),
    deleteProduct: (id) => DB.prepare("DELETE FROM products WHERE id=?").bind(id).run(),
    insertOrder: async (o) => (await DB.prepare(
      "INSERT INTO orders (num, created, status, tel4, pay, total, data) SELECT COALESCE(MAX(num),1000)+1, ?, ?, ?, ?, ?, ? FROM orders RETURNING num")
      .bind(o.created, o.status, o.tel4, o.pay, o.total, o.data).first()).num,
    getOrder: (num) => DB.prepare("SELECT * FROM orders WHERE num=?").bind(num).first(),
    updateOrder: (num, u) => DB.prepare("UPDATE orders SET status=?, data=?, mp_id=COALESCE(?, mp_id) WHERE num=?").bind(u.status, u.data, u.mp_id ?? null, num).run(),
    listOrders: async (status) => (await (status
      ? DB.prepare("SELECT * FROM orders WHERE status=? ORDER BY num DESC LIMIT 300").bind(status)
      : DB.prepare("SELECT * FROM orders ORDER BY num DESC LIMIT 300")).all()).results,
    kpis: (start, month) => DB.prepare(`SELECT
        COALESCE(SUM(created>=?),0) AS hoje, COALESCE(SUM(status='recebido'),0) AS aguardando, COALESCE(SUM(status IN ('pago','separando')),0) AS separar,
        COALESCE(SUM(CASE WHEN created>=? AND status NOT IN ('recebido','cancelado') THEN total ELSE 0 END),0) AS mes FROM orders`).bind(start, month).first(),
    couponUses: async () => Object.fromEntries((await DB.prepare(
      "SELECT json_extract(data,'$.cupom') AS c, COUNT(*) AS n FROM orders WHERE status!='cancelado' AND json_extract(data,'$.cupom') IS NOT NULL GROUP BY c").all()).results.map((r) => [r.c, r.n])),
    allOrders: async () => (await DB.prepare("SELECT * FROM orders ORDER BY num DESC").all()).results,
    oldOrders: async (before) => (await DB.prepare(
      "SELECT * FROM orders WHERE created<? AND json_extract(data,'$.anon') IS NULL ORDER BY num LIMIT 500").bind(before).all()).results,
    ordersByTel: async (tel) => (await DB.prepare(
      "SELECT * FROM orders WHERE json_extract(data,'$.cliente.tel')=? OR json_extract(data,'$.cliente.tel')=?").bind(tel, tel.replace(/^55(?=\d{10,11}$)/, "")).all()).results,
    // Fotos: no R2 (armazenamento de arquivos) quando o "FOTOS" está ligado; senão no próprio banco.
    // Fotos antigas que estão no banco continuam funcionando.
    putImage: (id, type, b64) => FOTOS
      ? FOTOS.put(`img/${id}`, Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { httpMetadata: { contentType: type } })
      : DB.prepare("INSERT INTO images (id, type, b64, created) VALUES (?, ?, ?, ?)").bind(id, type, b64, Date.now()).run(),
    getImage: async (id) => {
      const o = FOTOS && (await FOTOS.get(`img/${id}`));
      if (o) return { type: o.httpMetadata?.contentType || "image/webp", body: o.body };
      return DB.prepare("SELECT type, b64 FROM images WHERE id=?").bind(id).first();
    },
  };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await handleApi(request, env, d1Store(env.DB, env.FOTOS), (p) => ctx.waitUntil(p)); }
      catch (e) {
        console.error(e);
        return new Response(JSON.stringify({ error: "Erro no servidor. Tente de novo." }), { status: 500, headers: { "content-type": "application/json; charset=utf-8" } });
      }
    }
    return env.ASSETS.fetch(request);
  },
  // Todo dia de madrugada: apaga os dados pessoais de pedidos antigos (prazo no painel → Loja)
  async scheduled(event, env, ctx) {
    ctx.waitUntil(limparDadosAntigos(d1Store(env.DB, env.FOTOS)).then((n) => n && console.log(`dados apagados de ${n} pedido(s)`)));
  },
};
