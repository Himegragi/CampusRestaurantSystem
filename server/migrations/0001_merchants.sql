-- 商家資料由 Menu 元件負責；先建立此表，是因為 accounts.merchant_id 參照它（SDS §2.1）
CREATE TABLE merchants (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  location text,
  pickup_instructions text,
  accepting boolean NOT NULL DEFAULT false
);
