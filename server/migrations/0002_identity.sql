CREATE TABLE accounts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL,
  role text NOT NULL,
  merchant_id bigint,
  CONSTRAINT accounts_email_key UNIQUE (email),
  CONSTRAINT accounts_merchant_id_key UNIQUE (merchant_id),
  CONSTRAINT accounts_role_check CHECK (role IN ('STUDENT', 'MERCHANT', 'ADMIN')),
  CONSTRAINT accounts_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants (id),
  -- 只有 MERCHANT 有 merchant_id
  CONSTRAINT accounts_merchant_role_check CHECK ((role = 'MERCHANT') = (merchant_id IS NOT NULL))
);

CREATE TABLE login_codes (
  email text PRIMARY KEY,
  code_hash bytea NOT NULL,
  sent_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  used_at timestamptz
);

CREATE TABLE sessions (
  id text PRIMARY KEY,
  account_id bigint NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_account_id_idx ON sessions (account_id);
