-- Banco de dados da loja (Cloudflare D1)
CREATE TABLE IF NOT EXISTS orders (
  num      INTEGER PRIMARY KEY,
  created  INTEGER NOT NULL,
  status   TEXT    NOT NULL,          -- recebido | pago | separando | enviado | entregue | cancelado
  tel4     TEXT    NOT NULL,          -- 4 últimos dígitos do telefone (para acompanhar)
  pay      TEXT    NOT NULL,          -- pix | cartao | dinheiro
  total    REAL    NOT NULL,
  mp_id    TEXT,                      -- id do pagamento no Mercado Pago
  data     TEXT    NOT NULL           -- JSON com itens, cliente, entrega, histórico...
);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS orders_created ON orders(created);

-- Produtos: alterações dos produtos iniciais e produtos novos criados no painel (JSON)
CREATE TABLE IF NOT EXISTS products (
  id    TEXT PRIMARY KEY,
  data  TEXT NOT NULL
);

-- Fotos enviadas pelo painel
CREATE TABLE IF NOT EXISTS images (
  id       TEXT PRIMARY KEY,
  type     TEXT NOT NULL,
  b64      TEXT NOT NULL,
  created  INTEGER NOT NULL
);

-- Configurações (cfg) e chaves de integração (sec, nunca enviadas ao navegador)
CREATE TABLE IF NOT EXISTS settings (
  k  TEXT PRIMARY KEY,
  v  TEXT NOT NULL
);
