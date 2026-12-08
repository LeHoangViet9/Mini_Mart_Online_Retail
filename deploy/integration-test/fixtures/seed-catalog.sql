-- Run manually only against minimart_itest_catalog_db in the approved Test stack.
-- psql must be invoked with -v ON_ERROR_STOP=1.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM products WHERE id = 97001) THEN
    RAISE EXCEPTION 'Integration Test product ID 97001 already exists; inspect this Test database and do not overwrite it';
  END IF;
END $$;
INSERT INTO products(id, name, price, stock)
VALUES (97001, 'INTEGRATION TEST PRODUCT 97001', 100, 1000);
COMMIT;
