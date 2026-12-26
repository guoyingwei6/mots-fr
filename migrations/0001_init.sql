PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS "Book" (
  "slug" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "groupName" TEXT NOT NULL,
  "summary" TEXT NOT NULL DEFAULT '',
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "wordsCount" INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "Word" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "slug" TEXT NOT NULL UNIQUE,
  "word" TEXT NOT NULL,
  "displayWord" TEXT NOT NULL,
  "wordFolded" TEXT NOT NULL,
  "aliasFolded" TEXT NOT NULL DEFAULT '',
  "ipa" TEXT NOT NULL DEFAULT '',
  "cefr" TEXT NOT NULL DEFAULT '',
  "gender" TEXT NOT NULL DEFAULT '',
  "posLabel" TEXT NOT NULL DEFAULT '',
  "previewZh" TEXT NOT NULL DEFAULT '',
  "sensesJson" TEXT NOT NULL DEFAULT '[]',
  "formsJson" TEXT NOT NULL DEFAULT '[]',
  "examplesJson" TEXT NOT NULL DEFAULT '[]',
  "conjugationsJson" TEXT NOT NULL DEFAULT '[]',
  "tip" TEXT NOT NULL DEFAULT '',
  "enNote" TEXT NOT NULL DEFAULT '',
  "audioPath" TEXT NOT NULL DEFAULT '',
  "imagePath" TEXT NOT NULL DEFAULT '',
  "isBelgium" INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "BookWord" (
  "bookSlug" TEXT NOT NULL REFERENCES "Book"("slug") ON DELETE CASCADE,
  "wordSlug" TEXT NOT NULL REFERENCES "Word"("slug") ON DELETE CASCADE,
  "sortOrder" INTEGER NOT NULL,
  PRIMARY KEY ("bookSlug", "wordSlug")
);

CREATE TABLE IF NOT EXISTS "StarBook" (
  "bookSlug" TEXT NOT NULL PRIMARY KEY REFERENCES "Book"("slug") ON DELETE CASCADE,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" INTEGER NOT NULL
);

-- Stable wordSlug anchor decouples learning progress from dictionary rebuilds and autoincrement IDs.
-- Business mastery flag (isMastered) is decoupled from FSRS scheduling state (fsrsState 0..3).
CREATE TABLE IF NOT EXISTS "WordMemory" (
  "wordSlug" TEXT NOT NULL PRIMARY KEY,
  "isMastered" INTEGER NOT NULL DEFAULT 0,
  "fsrsState" INTEGER NOT NULL DEFAULT 0,
  "step" INTEGER NOT NULL DEFAULT 0,
  "dueAt" INTEGER NOT NULL DEFAULT 0,
  "stability" REAL NOT NULL DEFAULT 0,
  "difficulty" REAL NOT NULL DEFAULT 0,
  "elapsedDays" INTEGER NOT NULL DEFAULT 0,
  "scheduledDays" INTEGER NOT NULL DEFAULT 0,
  "reps" INTEGER NOT NULL DEFAULT 0,
  "lapses" INTEGER NOT NULL DEFAULT 0,
  "lastReviewedAt" INTEGER NOT NULL DEFAULT 0,
  "version" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "ReviewLog" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "requestId" TEXT NOT NULL UNIQUE,
  "wordSlug" TEXT NOT NULL,
  "rating" TEXT NOT NULL,
  "prevState" INTEGER NOT NULL,
  "nextState" INTEGER NOT NULL,
  "prevMastered" INTEGER NOT NULL,
  "nextMastered" INTEGER NOT NULL,
  "scheduledDays" INTEGER NOT NULL,
  "reviewedAt" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "Session" (
  "token" TEXT NOT NULL PRIMARY KEY,
  "createdAt" INTEGER NOT NULL,
  "expiresAt" INTEGER NOT NULL,
  "userAgent" TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS "Word_folded_idx" ON "Word" ("wordFolded");
CREATE INDEX IF NOT EXISTS "Word_alias_idx" ON "Word" ("aliasFolded");
CREATE INDEX IF NOT EXISTS "BookWord_book_sort_idx" ON "BookWord" ("bookSlug", "sortOrder");
CREATE INDEX IF NOT EXISTS "BookWord_word_idx" ON "BookWord" ("wordSlug");
CREATE INDEX IF NOT EXISTS "WordMemory_mastered_due_idx" ON "WordMemory" ("isMastered", "fsrsState", "dueAt");
CREATE INDEX IF NOT EXISTS "ReviewLog_time_idx" ON "ReviewLog" ("reviewedAt");
CREATE INDEX IF NOT EXISTS "ReviewLog_slug_idx" ON "ReviewLog" ("wordSlug");
