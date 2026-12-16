// Demonstração: o mesmo servidor da loja (app.js), rodando no navegador.
// Os dados ficam guardados só neste aparelho (localStorage).
import { handleApi } from "./app.js";
import { PRODUCTS } from "./catalog.js";

const KEY = "psm-demo-v2";
const ENV = { ADMIN_PASSWORD: "patty123", DEMO: true };

const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } };
let D = load();
const save = () => {
  try { localStorage.setItem(KEY, JSON.stringify(D)); }
  catch (e) { throw new Error("A memória do navegador encheu. Use fotos menores ou restaure os dados de exemplo."); }
};

function seed() {
  const now = Date.now(), h = 3600e3, ST = ["recebido", "pago", "separando", "enviado", "entregue"];
  const byId = Object.fromEntries(PRODUCTS.map((p) => [p.id, p]));
  const mk = (num, ago, nome, tel, items, pay, ship, status) => {
    const it = items.map(([id, s, q]) => ({ id, s, q, name: byId[id].name, price: byId[id].price }));
    const sub = Math.round(it.reduce((a, l) => a + l.price * l.q, 0) * 100) / 100, frete = ship.tipo === "entrega" ? 12 : 0;
    const hist = []; let t = now - ago * h;
    for (const s of ST) { hist.push({ s, t }); t += h * 0.7; if (s === status) break; }
    return { num, created: now - ago * h, status, tel4: tel.slice(-4), pay, total: sub + frete, mp_id: null,
      data: JSON.stringify({ items: it, sub, desc: 0, cupom: null, frete, cliente: { nome, tel, email: "" }, ship, obs: "", rastreio: "", hist, exemplo: true }) };
  };
  return {
    settings: null, secrets: {}, products: {},
    orders: [
      mk(1004, 1, "Beatriz Alves (exemplo)", "11955550104", [["fem-13", "M", 1], ["bd-1", "P", 1]], "dinheiro", { tipo: "entrega", end: "Rua Lilás, 8 – Vila Nova – São Paulo – CEP 01000-200" }, "recebido"),
      mk(1003, 3, "Marcos Lima (exemplo)", "11955550103", [["masc-1", "GG", 1]], "pix", { tipo: "entrega", end: "Av. Central, 45, apto 32 – Centro – São Paulo – CEP 01000-100" }, "pago"),
      mk(1002, 20, "Juliana Rocha (exemplo)", "11955550102", [["fem-5", "G", 1], ["kids-3", "6", 1]], "cartao", { tipo: "retirada", end: "" }, "enviado"),
      mk(1001, 50, "Carla Mendes (exemplo)", "11955550101", [["bd-2", "M", 2]], "pix", { tipo: "entrega", end: "Rua das Hortênsias, 120 – Jardim Flores – São Paulo – CEP 01000-000" }, "entregue"),
    ],
  };
}
if (!D) { D = seed(); save(); }

const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
const store = {
  getSettings: async () => clone(D.settings),
  putSettings: async (s) => { D.settings = clone(s); save(); },
  getSecrets: async () => clone(D.secrets || {}),
  putSecrets: async (s) => { D.secrets = clone(s); save(); },
  productRows: async () => Object.entries(D.products).map(([id, data]) => ({ id, data: clone(data) })),
  putProduct: async (id, data) => { D.products[id] = clone(data); save(); },
  deleteProduct: async (id) => { delete D.products[id]; save(); },
  insertOrder: async (o) => { const num = Math.max(1000, ...D.orders.map((x) => x.num)) + 1; D.orders.unshift({ ...o, num, mp_id: null }); save(); return num; },
  getOrder: async (num) => clone(D.orders.find((o) => o.num === num)),
  updateOrder: async (num, u) => { const o = D.orders.find((x) => x.num === num); if (o) { o.status = u.status; o.data = u.data; if (u.mp_id) o.mp_id = u.mp_id; save(); } },
  listOrders: async (status) => clone(D.orders.filter((o) => !status || o.status === status).sort((a, b) => b.num - a.num).slice(0, 300)),
  kpis: async (start, month) => ({
    hoje: D.orders.filter((o) => o.created >= start).length,
    aguardando: D.orders.filter((o) => o.status === "recebido").length,
    separar: D.orders.filter((o) => ["pago", "separando"].includes(o.status)).length,
    mes: D.orders.filter((o) => o.created >= month && !["recebido", "cancelado"].includes(o.status)).reduce((a, o) => a + o.total, 0),
  }),
  couponUses: async () => {
    const u = {};
    for (const o of D.orders) { if (o.status === "cancelado") continue; const c = JSON.parse(o.data).cupom; if (c) u[c] = (u[c] || 0) + 1; }
    return u;
  },
  putImage: async () => { throw new Error("sem servidor de fotos na demonstração"); },
  getImage: async () => null,
  allOrders: async () => clone([...D.orders].sort((a, b) => b.num - a.num)),
  oldOrders: async (before) => clone(D.orders.filter((o) => o.created < before && !JSON.parse(o.data).anon)),
  ordersByTel: async (tel) => clone(D.orders.filter((o) => { const t = JSON.parse(o.data).cliente?.tel; return t && (t === tel || t === tel.replace(/^55(?=\d{10,11}$)/, "")); })),
};

// Mesmo formato do fetch: a página chama LOCAL_API(caminho, {method, body, headers})
window.LOCAL_API = async (path, { method = "GET", body, headers = {} } = {}) => {
  D = load() || D; // outra aba pode ter mudado os dados
  const req = new Request("https://demo.local" + path, { method, headers, body: body == null ? undefined : body });
  try { return await handleApi(req, ENV, store); }
  catch (e) { return new Response(JSON.stringify({ error: e.message || "Erro" }), { status: 500, headers: { "content-type": "application/json" } }); }
};
window.DEMO_RESET = () => { D = seed(); save(); };
window.startApp && window.startApp();
