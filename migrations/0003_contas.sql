-- Contas de cliente (login por e-mail + código), endereços salvos e avisos por e-mail.
-- Quem já criou o banco antes: rode UMA vez o arquivo 0003_contas.console.sql no Console do D1.

CREATE TABLE IF NOT EXISTS customers (
  id         TEXT PRIMARY KEY,
  email      TEXT NOT NULL UNIQUE,
  name       TEXT,
  phone      TEXT,
  cpf        TEXT,
  created_at INTEGER,
  updated_at INTEGER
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
  last_seen_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sessions_customer ON sessions(customer_id);

-- Quais e-mails de aviso já foram enviados para o pedido (pago, producao, enviado, entregue)
ALTER TABLE orders ADD COLUMN notified TEXT;
