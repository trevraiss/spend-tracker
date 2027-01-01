-- SPDX-License-Identifier: AGPL-3.0-only
-- Daily exchange rates, and each transaction's amount in the household's base currency.

-- How much of a currency one euro buys. EUR itself is stored too, as 1, so every conversion works the same way.
-- Currency first, because a conversion looks for one currency's latest rate up to a date.
CREATE TABLE fx_rates (
  quote_currency  CHAR(3) NOT NULL,
  rate_date       DATE NOT NULL,
  rate_per_eur    DECIMAL(19,10) NOT NULL,
  PRIMARY KEY (quote_currency, rate_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Empty until an import is final, and for as long as there's no rate. base_currency says what amount_base is in, so
-- amounts are converted again if the household's base currency changes.
ALTER TABLE transactions
  ADD COLUMN amount_base DECIMAL(19,4) NULL AFTER currency,
  ADD COLUMN base_currency CHAR(3) NULL AFTER amount_base,
  ADD COLUMN fx_rate DECIMAL(19,10) NULL AFTER base_currency,
  ADD COLUMN fx_rate_date DATE NULL AFTER fx_rate;
