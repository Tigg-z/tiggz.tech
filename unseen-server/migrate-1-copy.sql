-- Move from "one person = one MDBList user" to Unseen accounts. Run schema.sql first.
-- Safe to run twice: people who are already copied are skipped.
INSERT OR IGNORE INTO accounts (id, name, name_lower, shared, created)
  SELECT 'm' || id,
    CASE WHEN EXISTS (SELECT 1 FROM people q WHERE q.name_lower = p.name_lower AND q.id < p.id) THEN name || '-' || id ELSE name END,
    CASE WHEN EXISTS (SELECT 1 FROM people q WHERE q.name_lower = p.name_lower AND q.id < p.id) THEN name_lower || '-' || id ELSE name_lower END,
    shared, updated
  FROM people p;
INSERT OR IGNORE INTO links (service, sid, account, name, name_lower, access, refresh, expires, snapshot, updated)
  SELECT 'mdblist', CAST(id AS TEXT), 'm' || id, name, name_lower, access, refresh, expires, snapshot, updated FROM people
  WHERE 'm' || id IN (SELECT id FROM accounts);
INSERT OR IGNORE INTO logins (hash, account, expires)
  SELECT hash, 'm' || person, expires FROM sessions WHERE 'm' || person IN (SELECT id FROM accounts);
