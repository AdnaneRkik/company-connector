-- Each visitor of the demo gets a workspace of their own, so nobody sees or changes somebody else's test.
CREATE TABLE sessions (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, person TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL,
  before TEXT NOT NULL, after TEXT NOT NULL, reason TEXT NOT NULL, asked_by TEXT NOT NULL, app TEXT NOT NULL, created INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting', decided_by TEXT, decided INTEGER
);
CREATE UNIQUE INDEX one_waiting ON requests (workspace, kind, target) WHERE status = 'waiting';
CREATE TABLE log (id INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL, person TEXT NOT NULL, app TEXT NOT NULL, what TEXT NOT NULL, result TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX log_by_workspace ON log (workspace, created);
-- How often something happened today, for the limits of the public demo.
CREATE TABLE counters (day TEXT NOT NULL, what TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, what));
