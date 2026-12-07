-- 訂單與明細（SDS 3.3.1）。名稱與單價是送單當下的快照，之後改商品不影響訂單（FR-010）
CREATE TABLE orders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id bigint NOT NULL REFERENCES accounts (id),
  merchant_id bigint NOT NULL REFERENCES merchants (id),
  merchant_name text NOT NULL,
  submission_key uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('PENDING_ACCEPTANCE', 'PREPARING', 'READY_FOR_PICKUP', 'COMPLETED', 'CANCELLED', 'UNCOLLECTED')),
  total integer NOT NULL CHECK (total >= 0),
  pickup_code text NOT NULL CHECK (pickup_code ~ '^[0-9]{4}$'),
  cancel_reason text,
  cancelled_by text CHECK (cancelled_by IN ('STUDENT', 'MERCHANT')),
  created_at timestamptz NOT NULL,
  accepted_at timestamptz,
  ready_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  uncollected_at timestamptz,
  -- 同一學生同一識別最多一張訂單（FR-015）
  CONSTRAINT orders_student_submission_key UNIQUE (student_id, submission_key)
);
CREATE INDEX orders_student_id_idx ON orders (student_id, id DESC);
CREATE INDEX orders_merchant_status_idx ON orders (merchant_id, status);

-- line_no 是原始明細順序；同一商品可因備註不同出現多列
CREATE TABLE order_items (
  order_id bigint NOT NULL REFERENCES orders (id),
  line_no smallint NOT NULL,
  product_id bigint NOT NULL REFERENCES products (id),
  product_name text NOT NULL,
  unit_price integer NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  subtotal integer NOT NULL,
  note text NOT NULL DEFAULT '',
  PRIMARY KEY (order_id, line_no)
);
