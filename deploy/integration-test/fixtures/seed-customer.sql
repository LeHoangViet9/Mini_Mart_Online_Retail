-- Run manually only against minimart_itest_customer_db in the approved Test stack.
-- psql must be invoked with -v ON_ERROR_STOP=1.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM customers WHERE id = 97001) THEN
    RAISE EXCEPTION 'Integration Test customer ID 97001 already exists; inspect this Test database and do not overwrite it';
  END IF;
END $$;
INSERT INTO customers(id, name, balance)
VALUES (97001, 'INTEGRATION TEST CUSTOMER 97001', 100000000);
COMMIT;
