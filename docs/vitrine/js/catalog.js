// Catálogo inicial da loja. Tudo aqui pode ser alterado pelo painel
// (nome, foto, preço, tamanhos, esgotados, “no site”), e o painel também cria produtos novos.
const ADULT = ["P", "M", "G", "GG"];
const KIDS = ["2", "4", "6", "8", "10", "12"];

const NAMES = {
  bd: ["Poá preto", "Ursinhos marinho", "Florzinha verde-água", "Floral rosé", "Florzinha coral"],
  fem: ["Estampado pink", "Turquesa estampado", "Azul royal", "Lilás estampado", "Donuts rosé", "Camisola ursinhos", "Lilás liso", "Americano verde", "Camisola lavanda", "Camisola floral azul", "Americano verde-água", "Ursinhos rosé", "Nuvens azul", "Terracota"],
  masc: ["Longo marrom", "Curto azul com botões", "Marinho com calça estampada", "Longo bordô", "Curto azul royal", "Azul-claro gola V"],
  kids: ["Ursinho listrado rosa", "Ursinho listrado (babadinho)", "Vaquinha"],
};
const BASE = { bd: 59.9, fem: 69.9, masc: 79.9, kids: 49.9, dest: 74.9 };
const EXTRA = { "fem-6": 64.9, "fem-9": 64.9, "fem-10": 64.9, "masc-1": 99.9, "masc-3": 99.9, "masc-4": 99.9, "masc-6": 99.9 };

export const CATS = { bd: "Baby doll", fem: "Feminino", masc: "Masculino", kids: "Kids", dest: "Destaque" };

// Tamanho das fotos de cada categoria (todas da mesma categoria ficam iguais)
export const PHOTO = { bd: [800, 1000], fem: [720, 1200], masc: [720, 1200], kids: [900, 1200], dest: [800, 1000] };

export const PRODUCTS = [
  ...Object.entries(NAMES).flatMap(([cat, names]) =>
    names.map((name, i) => {
      const id = `${cat}-${i + 1}`;
      return { id, name, cat, imgs: [`img/${id}.webp`], price: EXTRA[id] ?? BASE[cat], sizes: cat === "kids" ? KIDS : ADULT, desc: "" };
    })),
  { id: "cer", name: "Cerejinhas", cat: "dest", price: BASE.dest, sizes: ADULT,
    desc: "Blusinha e short marinho com cerejas vermelhas.", imgs: ["cer-1", "cer-2", "cer-3", "cer-tec"].map((s) => `img/${s}.webp`) },
  { id: "urso", name: "Ursinhos menta", cat: "dest", price: BASE.dest, sizes: ADULT,
    desc: "Conjunto verde-menta com ursinhos e corações.", imgs: ["urso-1", "urso-tec"].map((s) => `img/${s}.webp`) },
];

export const DEFAULT_SETTINGS = {
  guardarDados: 12, // meses que os dados pessoais dos pedidos ficam guardados (LGPD)
  whatsapp: "553299135559", // WhatsApp da loja: +55 32 9913-5559
  instagram: "pattysonhosmoda",
  frete: 12,               // frete fixo em R$
  freteGratis: 200,        // frete grátis acima deste valor (0 = desligado)
  retirada: "Combinamos o endereço e o horário da retirada pelo WhatsApp.",
  aceitaNaEntrega: true,   // aceitar pagamento na entrega/retirada
  cartao: true,            // aceitar cartão (precisa do Mercado Pago conectado)
  cupons: [{ code: "BEMVINDA10", tipo: "pct", valor: 10, min: 0, ate: "", ativo: true }],
  avisos: ["Frete grátis acima de R$ 200", "10% OFF na primeira compra: BEMVINDA10", "Pague no Pix ou cartão"],
  // Pix: "mp" = pelo Mercado Pago (confirma sozinho) · "chave" = direto na chave da loja (a loja confirma)
  pix: { modo: "mp", tipo: "", chave: "", nome: "", cidade: "" },
  telegram: { chat: "", nome: "" },
  mpConta: null,
};
