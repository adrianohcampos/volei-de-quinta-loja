-- Só para quem já criou o banco com a versão anterior (sem Pix direto).
-- npx wrangler d1 execute volei-de-quinta-db --remote --file=migrations/0002_pix_direto.sql
ALTER TABLE orders ADD COLUMN payment_method TEXT;
ALTER TABLE orders ADD COLUMN customer_reported_at INTEGER;
UPDATE orders SET payment_method = 'mercadopago' WHERE payment_method IS NULL;
