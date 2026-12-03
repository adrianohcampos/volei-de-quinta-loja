-- Banco D1 da loja Vôlei de Quinta
-- Rode uma vez: npx wrangler d1 execute volei-de-quinta-db --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  expires_at INTEGER
);

-- Catálogo espelhado da Vavi (atualizado automaticamente)
CREATE TABLE IF NOT EXISTS products (
  id               TEXT PRIMARY KEY,
  code             TEXT,
  name             TEXT,
  product_name     TEXT,
  cover_url        TEXT,
  description_html TEXT,
  attributes       TEXT,          -- JSON: ["Cor","Tamanho"]
  photos           TEXT,          -- JSON: ["https://..."]
  min_price        REAL,
  regular_min      REAL,
  active           INTEGER DEFAULT 1,
  list_order       INTEGER DEFAULT 0,
  seen_at          INTEGER DEFAULT 0,
  detail_synced_at INTEGER DEFAULT 0,
  featured         INTEGER DEFAULT 0,   -- produto em destaque (aparece primeiro)
  featured_order   INTEGER DEFAULT 0,
  unit_cost        REAL                 -- custo de produção por peça na Vavi
);

CREATE TABLE IF NOT EXISTS variations (
  sku         TEXT PRIMARY KEY,
  product_id  TEXT NOT NULL,
  vals        TEXT,               -- JSON: ["Branca","P"]
  price       REAL,
  promo_price REAL,
  raw         TEXT,
  position    INTEGER DEFAULT 0,
  active      INTEGER DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_variations_product ON variations(product_id);

CREATE TABLE IF NOT EXISTS shipping_quotes (
  id         TEXT PRIMARY KEY,
  cep        TEXT,
  subtotal   REAL,
  options    TEXT,
  expires_at INTEGER
);

CREATE TABLE IF NOT EXISTS orders (
  id              TEXT PRIMARY KEY,   -- ex.: VQ7KD2MX (vira o "code" na Vavi)
  access_token    TEXT NOT NULL,
  email           TEXT,
  created_at      INTEGER,
  updated_at      INTEGER,
  status          TEXT,               -- aguardando_pagamento | pago | enviado_vavi | confirmado | erro_vavi | descartado_vavi | expirado | cancelado | erro_pagamento
  buyer           TEXT,
  items           TEXT,
  subtotal        REAL,
  shipping_amount REAL,
  shipping_name   TEXT,
  total           REAL,
  mp_payment_id   TEXT,
  mp_checked_at   INTEGER DEFAULT 0,
  pix_qr          TEXT,
  pix_qr_base64   TEXT,
  pix_ticket_url  TEXT,
  pix_expires_at  INTEGER,
  paid_at         INTEGER,
  vavi_draft_id   TEXT,
  vavi_order_id   TEXT,
  vavi_nsu        TEXT,
  vavi_status     TEXT,
  vavi_error      TEXT,
  tracking_code   TEXT,
  tracking_url    TEXT,
  carrier         TEXT,
  payment_method  TEXT,               -- pix_direto | mercadopago
  customer_reported_at INTEGER,       -- cliente clicou em "Já paguei" (Pix direto)
  notified        TEXT,               -- avisos por e-mail já enviados (pago,producao,enviado,entregue)
  cancel_reason   TEXT,               -- motivo do cancelamento feito no painel
  cancelled_at    INTEGER,
  vavi_cost       REAL,               -- quanto foi pago à Vavi por este pedido (produção + frete)
  payment_fee     REAL                -- taxa do meio de pagamento
);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_vavi_order ON orders(vavi_order_id);
CREATE INDEX IF NOT EXISTS idx_orders_vavi_draft ON orders(vavi_draft_id);

CREATE TABLE IF NOT EXISTS webhook_events (
  id          TEXT PRIMARY KEY,
  source      TEXT,
  received_at INTEGER
);

-- Contas de cliente (login por e-mail + código) e endereços salvos
CREATE TABLE IF NOT EXISTS customers (
  id         TEXT PRIMARY KEY,
  email      TEXT NOT NULL UNIQUE,
  name       TEXT,
  phone      TEXT,
  cpf        TEXT,
  created_at INTEGER,
  updated_at INTEGER,
  verified   INTEGER DEFAULT 1     -- 0 = cadastro rápido ainda sem confirmação por código
);

CREATE TABLE IF NOT EXISTS addresses (
  id           TEXT PRIMARY KEY,
  customer_id  TEXT NOT NULL,
  cep          TEXT,
  street       TEXT,
  number       TEXT,
  complement   TEXT,
  neighborhood TEXT,
  city         TEXT,
  state        TEXT,
  created_at   INTEGER,
  last_used_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_addresses_customer ON addresses(customer_id);

CREATE TABLE IF NOT EXISTS login_codes (
  email        TEXT PRIMARY KEY,
  code_hash    TEXT,
  expires_at   INTEGER,
  attempts     INTEGER DEFAULT 0,
  last_sent_at INTEGER,
  window_start INTEGER,
  sends        INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash   TEXT PRIMARY KEY,
  customer_id  TEXT NOT NULL,
  created_at   INTEGER,
  expires_at   INTEGER,
  last_seen_at INTEGER,
  verified     INTEGER DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_sessions_customer ON sessions(customer_id);

-- Limites de acesso por IP (proteção contra abuso)
CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER, window_start INTEGER);
