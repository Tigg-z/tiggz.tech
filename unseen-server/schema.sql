CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY,          -- MDBList user id
  name TEXT NOT NULL,
  name_lower TEXT NOT NULL,
  shared INTEGER NOT NULL DEFAULT 0,
  access TEXT NOT NULL,            -- encrypted
  refresh TEXT,                    -- encrypted
  expires INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS people_name ON people (name_lower);
CREATE TABLE IF NOT EXISTS sessions (
  hash TEXT PRIMARY KEY,           -- SHA-256 of the browser's session code
  person INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_person ON sessions (person);
