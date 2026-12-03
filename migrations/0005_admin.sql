-- Cancelamento com motivo, controle financeiro, produtos em destaque e limites de acesso.
-- Rode UMA vez o arquivo 0005_admin.console.sql no Console do D1.
ALTER TABLE orders ADD COLUMN cancel_reason TEXT;
ALTER TABLE orders ADD COLUMN cancelled_at INTEGER;
ALTER TABLE orders ADD COLUMN vavi_cost REAL;       -- quanto você pagou à Vavi por este pedido (produção + frete)
ALTER TABLE orders ADD COLUMN payment_fee REAL;     -- taxa do meio de pagamento (Mercado Pago)
ALTER TABLE products ADD COLUMN featured INTEGER DEFAULT 0;
ALTER TABLE products ADD COLUMN featured_order INTEGER DEFAULT 0;
ALTER TABLE products ADD COLUMN unit_cost REAL;     -- custo de produção por peça na Vavi (para estimar o lucro)
CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER, window_start INTEGER);
