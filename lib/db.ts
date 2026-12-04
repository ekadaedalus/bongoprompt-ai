import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

// A single SQLite file at data/bongoprompt.db. Built into Node, so there is no server or package to install.
const dataDir = path.join(process.cwd(), "data");
mkdirSync(dataDir, { recursive: true });

// Reuse one connection across hot reloads in development.
const globalForDb = globalThis as unknown as { bongoDb?: DatabaseSync };

function open() {
  const db = new DatabaseSync(path.join(dataDir, "bongoprompt.db"));
  // Several processes (dev server, build workers) can open the file at once: wait instead of failing.
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      name          TEXT NOT NULL,
      email         TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      -- Email verification: a 6-digit code is emailed on sign-up. Only its SHA-256 hash is stored.
      email_verified    INTEGER NOT NULL DEFAULT 0,
      verify_code_hash  TEXT,
      verify_expires_at INTEGER, -- ms since epoch
      verify_attempts   INTEGER NOT NULL DEFAULT 0,
      verify_sent_at    INTEGER  -- ms since epoch, for the resend cooldown
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token      TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    -- Confirmed trip plans. The id (e.g. BT-7K2QXM) is generated once, on confirm.
    CREATE TABLE IF NOT EXISTS trips (
      id          TEXT PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      origin      TEXT,
      destination TEXT NOT NULL,
      checkin     TEXT NOT NULL,
      checkout    TEXT NOT NULL,
      total       INTEGER NOT NULL,
      data        TEXT NOT NULL, -- full TripRecord as JSON
      status      TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'booked', 'completed', 'cancelled')),
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS trips_by_user ON trips(user_id, created_at);
    -- Real local guides who applied through "Become a guide". One profile per account.
    -- Travellers only see a profile once an admin has verified it (status = 'verified').
    CREATE TABLE IF NOT EXISTS guides (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      name        TEXT NOT NULL,
      phone       TEXT NOT NULL,
      city        TEXT NOT NULL,
      city_key    TEXT NOT NULL, -- normalized city for matching, e.g. "coxs bazar"
      specialty   TEXT NOT NULL,
      hourly_rate INTEGER NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      nid              TEXT NOT NULL DEFAULT '', -- national ID number; shown to admins only
      experience_years INTEGER NOT NULL DEFAULT 0,
      about            TEXT NOT NULL DEFAULT '',
      status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected')),
      review_note      TEXT NOT NULL DEFAULT '', -- the reviewer's reason when rejected
      submitted_at     TEXT NOT NULL DEFAULT '', -- last time the guide sent the profile for review
      reviewed_at      TEXT
    );
    CREATE INDEX IF NOT EXISTS guides_by_city ON guides(city_key);
  `);

  // Migration: guides who signed up before verification existed get the review columns.
  // They start as "pending" with no NID, so they are hidden until they add one and are verified.
  const guideColumns = db.prepare("PRAGMA table_info(guides)").all().map((c) => String(c.name));
  if (!guideColumns.includes("status")) {
    db.exec(`
      ALTER TABLE guides ADD COLUMN nid TEXT NOT NULL DEFAULT '';
      ALTER TABLE guides ADD COLUMN experience_years INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE guides ADD COLUMN about TEXT NOT NULL DEFAULT '';
      ALTER TABLE guides ADD COLUMN status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected'));
      ALTER TABLE guides ADD COLUMN review_note TEXT NOT NULL DEFAULT '';
      ALTER TABLE guides ADD COLUMN submitted_at TEXT NOT NULL DEFAULT '';
      ALTER TABLE guides ADD COLUMN reviewed_at TEXT;
      UPDATE guides SET submitted_at = created_at;
    `);
  }

  // Migration: trips created before trip status existed get the column, with every row "upcoming".
  const tripColumns = db.prepare("PRAGMA table_info(trips)").all().map((c) => String(c.name));
  if (!tripColumns.includes("status")) {
    db.exec(
      `ALTER TABLE trips ADD COLUMN status TEXT NOT NULL DEFAULT 'upcoming'
       CHECK (status IN ('upcoming', 'booked', 'completed', 'cancelled'))`
    );
  }

  // Migration: users who registered before email verification existed get the verification columns,
  // and every existing account is marked verified so nobody already registered is locked out.
  // Runs in a write transaction and re-checks the columns, so two processes opening the file at once
  // (dev server, build workers) cannot both try to add them.
  const userColumns = () => db.prepare("PRAGMA table_info(users)").all().map((c) => String(c.name));
  if (!userColumns().includes("verify_sent_at")) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const cols = userColumns();
      if (!cols.includes("email_verified")) {
        db.exec(`
          ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
          UPDATE users SET email_verified = 1;
        `);
      }
      if (!cols.includes("verify_code_hash")) db.exec("ALTER TABLE users ADD COLUMN verify_code_hash TEXT");
      if (!cols.includes("verify_expires_at")) db.exec("ALTER TABLE users ADD COLUMN verify_expires_at INTEGER");
      if (!cols.includes("verify_attempts")) {
        db.exec("ALTER TABLE users ADD COLUMN verify_attempts INTEGER NOT NULL DEFAULT 0");
      }
      if (!cols.includes("verify_sent_at")) db.exec("ALTER TABLE users ADD COLUMN verify_sent_at INTEGER");
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  return db;
}

export const db = globalForDb.bongoDb ?? (globalForDb.bongoDb = open());
