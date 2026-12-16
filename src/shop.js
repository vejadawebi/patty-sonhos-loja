// Regras da loja usadas pelo servidor e pela demonstração (mesmo código nos dois).
import { PRODUCTS, CATS, DEFAULT_SETTINGS } from "./catalog.js";

export const STATUS = ["recebido", "pago", "separando", "enviado", "entregue"];
export const ALL_STATUS = [...STATUS, "cancelado"];

export const str = (v, max = 200) => String(v ?? "").trim().slice(0, max);
export const digits = (v) => String(v ?? "").replace(/\D/g, "");
export const round2 = (n) => Math.round(n * 100) / 100;
const money = (v, max = 100000) => round2(Math.max(0, Math.min(max, +String(v ?? "").replace(",", ".") || 0)));

// Data de hoje no horário de Brasília (AAAA-MM-DD)
export const brToday = (now = Date.now()) => new Date(now - 3 * 3600e3).toISOString().slice(0, 10);

/* ---------------- configurações ---------------- */
export function normCoupons(c) {
  if (Array.isArray(c)) return c;
  // formato antigo: { CODIGO: porcentagem }
  return Object.entries(c || {}).map(([code, pct]) => ({ code, tipo: "pct", valor: +pct, min: 0, ate: "", ativo: true }));
}
export function cleanCoupon(c) {
  const code = str(c.code, 30).toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  const tipo = ["pct", "valor", "frete"].includes(c.tipo) ? c.tipo : "pct";
  const valor = tipo === "frete" ? 0 : tipo === "pct" ? Math.round(Math.min(90, money(c.valor))) : money(c.valor, 10000);
  const ate = /^\d{4}-\d{2}-\d{2}$/.test(c.ate || "") ? c.ate : "";
  if (!code) throw new Error("Digite o código do cupom.");
  if (tipo !== "frete" && !(valor > 0)) throw new Error(`Cupom ${code}: informe o valor do desconto.`);
  return { code, tipo, valor, min: money(c.min, 100000), ate, ativo: c.ativo !== false };
}
export function loadSettings(raw) {
  const s = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  s.cupons = normCoupons(s.cupons);
  s.pix = { ...DEFAULT_SETTINGS.pix, ...(s.pix || {}) };
  s.telegram = { ...DEFAULT_SETTINGS.telegram, ...(s.telegram || {}) };
  if (!Array.isArray(s.avisos)) s.avisos = DEFAULT_SETTINGS.avisos;
  return s;
}

/* ---------------- formas de pagamento ativas ---------------- */
export function payModes(s, sec = {}, env = {}) {
  const mp = !!(env.MP_ACCESS_TOKEN || sec.mpToken);
  const chave = !!(s.pix.chave && s.pix.nome && s.pix.cidade);
  const teste = !mp && !chave;
  const pix = teste ? "teste" : (s.pix.modo === "chave" && chave) || !mp ? "chave" : "mp";
  const cartao = mp ? (s.cartao !== false ? "mp" : null) : teste ? "teste" : null;
  return { pix, cartao, teste, mp, chave };
}
export const mpToken = (sec = {}, env = {}) => env.MP_ACCESS_TOKEN || sec.mpToken || "";

/* ---------------- cupons ---------------- */
const couponText = (c) => c.tipo === "pct" ? `${c.valor}% de desconto` : c.tipo === "valor" ? `R$ ${c.valor.toFixed(2).replace(".", ",")} de desconto` : "frete grátis";
export function findCoupon(s, code, sub, now = Date.now()) {
  code = str(code, 30).toUpperCase();
  const c = s.cupons.find((x) => x.code === code);
  if (!c || !c.ativo) return { ok: false, msg: "Cupom inválido." };
  if (c.ate && brToday(now) > c.ate) return { ok: false, msg: "Este cupom expirou." };
  if (sub != null && c.min && sub < c.min) return { ok: false, msg: `Este cupom vale para compras a partir de R$ ${c.min.toFixed(2).replace(".", ",")}.` };
  return { ok: true, code: c.code, tipo: c.tipo, valor: c.valor, min: c.min, texto: couponText(c) };
}

/* ---------------- catálogo ---------------- */
// rows: [{ id, data }] vindos do banco. Produtos base podem ser alterados; produtos novos ficam inteiros no banco.
export function buildCatalog(rows) {
  const over = Object.fromEntries(rows.map((r) => [r.id, typeof r.data === "string" ? JSON.parse(r.data) : r.data]));
  const base = PRODUCTS.map((p, i) => ({ ...p, active: true, off: [], sort: i, ...(over[p.id] || {}), id: p.id, base: true }));
  const novos = rows.filter((r) => !PRODUCTS.some((p) => p.id === r.id)).map((r) => ({ active: true, off: [], sort: 1e6, ...over[r.id], id: r.id }));
  return [...base, ...novos].filter((p) => !p.deleted)
    .map((p) => ({ ...p, img: (p.imgs && p.imgs[0]) || "img/logo.png", imgs: p.imgs && p.imgs.length ? p.imgs : ["img/logo.png"] }))
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
}
const IMG_OK = /^(img\/[a-z0-9-]+\.webp|api\/img\/[a-z0-9]+|data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+)$/;
export function cleanProduct(b) {
  const name = str(b.name, 80);
  if (!name) throw new Error("Digite o nome do produto.");
  const cat = CATS[b.cat] ? b.cat : null;
  if (!cat) throw new Error("Escolha a categoria.");
  const sizes = [...new Set((Array.isArray(b.sizes) ? b.sizes : []).map((s) => str(s, 12)).filter(Boolean))].slice(0, 15);
  if (!sizes.length) throw new Error("Informe pelo menos um tamanho.");
  const imgs = (Array.isArray(b.imgs) ? b.imgs : []).filter((u) => typeof u === "string" && IMG_OK.test(u)).slice(0, 6);
  if (!imgs.length) throw new Error("Coloque pelo menos uma foto.");
  const price = money(b.price, 10000);
  if (!(price > 0)) throw new Error("Informe o preço.");
  return { name, cat, price, sizes, off: (Array.isArray(b.off) ? b.off : []).filter((s) => sizes.includes(s)),
    imgs, desc: str(b.desc, 300), active: b.active !== false, ...(Number.isFinite(+b.sort) ? { sort: +b.sort } : {}) };
}

/* ---------------- pedido: preços sempre calculados aqui ---------------- */
export function quote(catalog, s, items, ship, code) {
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
  let c = null;
  if (str(code)) { c = findCoupon(s, code, sub); if (!c.ok) throw new Error(c.msg); }
  const desc = !c ? 0 : c.tipo === "pct" ? round2(sub * c.valor / 100) : c.tipo === "valor" ? Math.min(c.valor, sub) : 0;
  const gratis = (c && c.tipo === "frete") || (s.freteGratis > 0 && sub - desc >= s.freteGratis);
  const frete = ship === "entrega" ? (gratis ? 0 : +s.frete || 0) : 0;
  return { lines, sub, desc, cupom: c ? c.code : null, frete, total: round2(sub - desc + frete) };
}

/* ---------------- Pix copia e cola (padrão BR Code do Banco Central) ---------------- */
export function crc16(s) {
  let crc = 0xffff;
  for (const b of new TextEncoder().encode(s)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
const plain = (t, max) => str(t, 200).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 .-]/g, "").toUpperCase().trim().slice(0, max);
const f = (id, v) => id + String(v.length).padStart(2, "0") + v;
export function normPixKey(tipo, chave) {
  chave = str(chave, 77);
  if (tipo === "cpf") return digits(chave);
  if (tipo === "tel") { const d = digits(chave); return d.length >= 12 && d.startsWith("55") ? "+" + d : "+55" + d; }
  if (tipo === "email") return chave.toLowerCase();
  return chave.replace(/\s/g, "");
}
export function checkPixKey(tipo, chave) {
  if (tipo === "cpf" && ![11, 14].includes(chave.length)) return "CPF tem 11 números e CNPJ tem 14.";
  if (tipo === "tel" && !/^\+55\d{10,11}$/.test(chave)) return "Celular com DDD, ex.: (11) 98765-4321.";
  if (tipo === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(chave)) return "E-mail inválido.";
  if (tipo === "aleatoria" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(chave)) return "A chave aleatória tem o formato 1234abcd-12ab-34cd-56ef-123456abcdef.";
  if (!["cpf", "tel", "email", "aleatoria"].includes(tipo)) return "Escolha o tipo da chave.";
  return "";
}
export function pixPayload({ chave, nome, cidade, valor, txid, msg }) {
  const conta = f("00", "br.gov.bcb.pix") + f("01", chave) + (msg ? f("02", plain(msg, 40)) : "");
  const tx = (plain(txid || "", 25).replace(/[^A-Z0-9]/g, "") || "***");
  const body = f("00", "01") + f("26", conta) + f("52", "0000") + f("53", "986") +
    (valor > 0 ? f("54", round2(valor).toFixed(2)) : "") + f("58", "BR") +
    f("59", plain(nome, 25) || "LOJA") + f("60", plain(cidade, 15) || "BRASIL") + f("62", f("05", tx)) + "6304";
  return body + crc16(body);
}

/* ---------------- visão pública ---------------- */
export function publicSettings(s, modes) {
  return { whatsapp: s.whatsapp, instagram: s.instagram, frete: s.frete, freteGratis: s.freteGratis, retirada: s.retirada,
    aceitaNaEntrega: s.aceitaNaEntrega, avisos: s.avisos, guardarDados: s.guardarDados, pagamentos: { pix: modes.pix, cartao: modes.cartao } };
}
export { CATS };
