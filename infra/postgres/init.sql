-- Haatghor PostgreSQL 18 Container Initialization Script
-- Minimal boot setup for the default `haatghor` database.
-- Full idempotent role/database/privilege provisioning across `haatghor` and `haatghor_test`
-- is handled by `pnpm db:bootstrap` (`packages/db/scripts/bootstrap.ts`).

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'haatghor_migrator') THEN
    CREATE ROLE haatghor_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD 'haatghor_migrator_dev';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'haatghor_app') THEN
    CREATE ROLE haatghor_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD 'haatghor_app_dev';
  END IF;
END
$$;

ALTER ROLE haatghor_app SET statement_timeout = '5000';
ALTER ROLE haatghor_app SET idle_in_transaction_session_timeout = '10000';
ALTER ROLE haatghor_app SET lock_timeout = '2000';

ALTER DATABASE haatghor OWNER TO haatghor_migrator;
ALTER SCHEMA public OWNER TO haatghor_migrator;

GRANT USAGE ON SCHEMA public TO haatghor_app;

ALTER DEFAULT PRIVILEGES FOR ROLE haatghor_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO haatghor_app;

ALTER DEFAULT PRIVILEGES FOR ROLE haatghor_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO haatghor_app;
