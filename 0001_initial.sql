CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_order_id TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  booking_reference TEXT,
  total_amount TEXT NOT NULL,
  total_currency TEXT NOT NULL,
  airline TEXT,
  origin_iata TEXT,
  destination_iata TEXT,
  departing_at TEXT,
  arriving_at TEXT,
  passenger_count INTEGER NOT NULL CHECK(passenger_count BETWEEN 1 AND 9),
  test_mode INTEGER NOT NULL DEFAULT 1 CHECK(test_mode = 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS checkout_attempts (
  offer_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS quotas (
  name TEXT PRIMARY KEY,
  bucket TEXT NOT NULL,
  used INTEGER NOT NULL CHECK(used > 0)
);
