-- Run only after the new server is live and the copy is checked. Without this, "Delete my account" would leave an old copy.
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS people;
