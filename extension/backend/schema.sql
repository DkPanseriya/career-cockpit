-- Apply with:
--   wrangler d1 execute job-tracker --file=./schema.sql            (local)
--   wrangler d1 execute job-tracker --remote --file=./schema.sql   (production)
--
-- The Worker keeps exactly one table: the rate limiter for the OAuth routes.
-- It stores a coarse IP prefix (first two IPv4 octets or first three IPv6
-- groups) and a counter, never a full address, a token or any job data.

-- Crude fixed-window rate limiter. Rows are disposable; prune periodically.
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket        TEXT PRIMARY KEY,
  count         INTEGER NOT NULL,
  window_start  INTEGER NOT NULL
);
