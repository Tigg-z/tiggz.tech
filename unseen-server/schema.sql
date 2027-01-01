-- One Unseen account. It can have one link per service (MDBList now, others later).
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,              -- the Unseen name that friends type
  name_lower TEXT NOT NULL UNIQUE,
  shared INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS links (
  service TEXT NOT NULL,           -- 'mdblist'
  sid TEXT NOT NULL,               -- the person's user id on that service
  account TEXT NOT NULL,
  name TEXT NOT NULL,              -- their name on that service
  name_lower TEXT NOT NULL,
  access TEXT NOT NULL,            -- encrypted
  refresh TEXT,                    -- encrypted
  expires INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (service, sid),
  UNIQUE (account, service)
);
CREATE INDEX IF NOT EXISTS links_name ON links (service, name_lower);
CREATE TABLE IF NOT EXISTS logins (
  hash TEXT PRIMARY KEY,           -- SHA-256 of the browser's session code
  account TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS logins_account ON logins (account);
