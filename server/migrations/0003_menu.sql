-- 商家欄位長度（FR-004）；字數以 Unicode 字元計
ALTER TABLE merchants
  ADD CONSTRAINT merchants_name_check CHECK (char_length(name) BETWEEN 1 AND 30),
  ADD CONSTRAINT merchants_location_check CHECK (location IS NULL OR char_length(location) <= 100),
  ADD CONSTRAINT merchants_pickup_instructions_check CHECK (pickup_instructions IS NULL OR char_length(pickup_instructions) <= 100);

-- available 只檢查 >= 0：商家輸入上限 9999 由 MenuService 驗證，加回後可超過（SDS 3.2.4）
CREATE TABLE products (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  merchant_id bigint NOT NULL REFERENCES merchants (id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 50),
  unit_price integer NOT NULL CHECK (unit_price BETWEEN 1 AND 9999),
  listed boolean NOT NULL DEFAULT true,
  available integer NOT NULL CHECK (available >= 0)
);
CREATE INDEX products_merchant_id_idx ON products (merchant_id);
