CREATE TABLE IF NOT EXISTS "StudyDaily" (
  "studyDate" TEXT NOT NULL PRIMARY KEY,
  "durationSec" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS "ReviewLog_slug_time_idx"
  ON "ReviewLog" ("wordSlug", "reviewedAt");
