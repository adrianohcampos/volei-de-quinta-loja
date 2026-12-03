-- Cadastro rápido (nome + e-mail, sem código): conta e sessões "não confirmadas".
-- Rode UMA vez o arquivo 0004_cadastro_rapido.console.sql no Console do D1.
ALTER TABLE customers ADD COLUMN verified INTEGER DEFAULT 1;
ALTER TABLE sessions ADD COLUMN verified INTEGER DEFAULT 1;
