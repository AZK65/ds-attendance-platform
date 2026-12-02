-- Make the theory completion date optional. The column stays.
-- SQLite cannot change nullability in place, so the same rows are copied
-- into a new table and renamed back. No other table is touched.

PRAGMA foreign_keys=OFF;

CREATE TABLE "new_StudentTheoryCredit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "externalStudentId" INTEGER NOT NULL,
    "previousSchoolName" TEXT NOT NULL,
    "theoryCompletedOn" TEXT,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "updatedBy" TEXT
);

INSERT INTO "new_StudentTheoryCredit" ("id", "externalStudentId", "previousSchoolName", "theoryCompletedOn", "createdBy", "createdAt", "updatedAt", "updatedBy")
SELECT "id", "externalStudentId", "previousSchoolName", "theoryCompletedOn", "createdBy", "createdAt", "updatedAt", "updatedBy"
FROM "StudentTheoryCredit";

DROP TABLE "StudentTheoryCredit";

ALTER TABLE "new_StudentTheoryCredit" RENAME TO "StudentTheoryCredit";

CREATE UNIQUE INDEX "StudentTheoryCredit_externalStudentId_key" ON "StudentTheoryCredit"("externalStudentId");

PRAGMA foreign_keys=ON;
