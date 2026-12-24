-- Ephemeral probes. Only the digest of the proof sealed to the phone is retained.
CREATE TABLE page_test (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  expires INTEGER NOT NULL,
  received INTEGER
);
CREATE INDEX page_test_expires ON page_test(expires);
