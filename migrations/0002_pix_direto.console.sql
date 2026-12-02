ALTER TABLE orders ADD COLUMN payment_method TEXT; ALTER TABLE orders ADD COLUMN customer_reported_at INTEGER; UPDATE orders SET payment_method = 'mercadopago' WHERE payment_method IS NULL;
