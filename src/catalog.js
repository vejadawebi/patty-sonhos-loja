// Catálogo base da loja. Preço, esgotados e "no site" podem ser alterados pelo painel
// (ficam salvos no banco e têm prioridade sobre os valores daqui).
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

export const PRODUCTS = [
  ...Object.entries(NAMES).flatMap(([cat, names]) =>
    names.map((name, i) => {
      const id = `${cat}-${i + 1}`;
      return { id, name, cat, img: `img/${id}.webp`, price: EXTRA[id] ?? BASE[cat], sizes: cat === "kids" ? KIDS : ADULT };
    })),
  { id: "cer", name: "Cerejinhas", cat: "dest", img: "img/cer-1.webp", price: BASE.dest, sizes: ADULT,
    desc: "Blusinha e short marinho com cerejas vermelhas.", imgs: ["cer-1", "cer-2", "cer-3", "cer-tec"] },
  { id: "urso", name: "Ursinhos menta", cat: "dest", img: "img/urso-1.webp", price: BASE.dest, sizes: ADULT,
    desc: "Conjunto verde-menta com ursinhos e corações.", imgs: ["urso-1", "urso-tec"] },
];

export const DEFAULT_SETTINGS = {
  whatsapp: "",            // ex.: 5511999999999
  instagram: "pattysonhosmoda",
  frete: 12,               // frete fixo em R$
  freteGratis: 200,        // frete grátis acima deste valor (0 = desligado)
  retirada: "Combinamos o endereço e o horário da retirada pelo WhatsApp.",
  cupons: { BEMVINDA10: 10 }, // código: % de desconto
  aceitaNaEntrega: true,   // aceitar pagamento na entrega/retirada
};
