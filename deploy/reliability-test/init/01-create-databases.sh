#!/bin/sh
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv catalog_password REL_CATALOG_DB_PASSWORD
\getenv customer_password REL_CUSTOMER_DB_PASSWORD
\getenv order_password REL_ORDER_DB_PASSWORD
\getenv shipping_password REL_SHIPPING_DB_PASSWORD

CREATE ROLE rel_catalog LOGIN PASSWORD :'catalog_password';
CREATE ROLE rel_customer LOGIN PASSWORD :'customer_password';
CREATE ROLE rel_orders LOGIN PASSWORD :'order_password';
CREATE ROLE rel_shipping LOGIN PASSWORD :'shipping_password';

CREATE DATABASE minimart_rel_catalog_db OWNER rel_catalog;
CREATE DATABASE minimart_rel_customer_db OWNER rel_customer;
CREATE DATABASE minimart_rel_order_db OWNER rel_orders;
CREATE DATABASE minimart_rel_shipping_db OWNER rel_shipping;

REVOKE ALL ON DATABASE minimart_rel_catalog_db FROM PUBLIC;
REVOKE ALL ON DATABASE minimart_rel_customer_db FROM PUBLIC;
REVOKE ALL ON DATABASE minimart_rel_order_db FROM PUBLIC;
REVOKE ALL ON DATABASE minimart_rel_shipping_db FROM PUBLIC;
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
REVOKE CONNECT ON DATABASE minimart_rel_admin FROM PUBLIC;
SQL
