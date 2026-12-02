-- Theory completed at another school. Additive only: one new table.
-- School name and completion date. The learner licence from sign-up
-- is the proof, so this table stores no file and no school number.

-- CreateTable
CREATE TABLE "StudentTheoryCredit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "externalStudentId" INTEGER NOT NULL,
    "previousSchoolName" TEXT NOT NULL,
    "theoryCompletedOn" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "updatedBy" TEXT
);

-- CreateIndex
CREATE UNIQUE INDEX "StudentTheoryCredit_externalStudentId_key" ON "StudentTheoryCredit"("externalStudentId");
