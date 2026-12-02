-- Theory completed at another school. Additive only: new tables, no
-- changes to grades, attendance, signatures, contracts, or other tables.

-- CreateTable
CREATE TABLE "StudentTheoryCredit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "externalStudentId" INTEGER NOT NULL,
    "previousSchoolName" TEXT NOT NULL,
    "previousSchoolNumber" TEXT,
    "theoryCompletedOn" TEXT NOT NULL,
    "note" TEXT,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "updatedBy" TEXT,
    "currentFileId" TEXT
);

-- CreateIndex
CREATE UNIQUE INDEX "StudentTheoryCredit_externalStudentId_key" ON "StudentTheoryCredit"("externalStudentId");

-- CreateTable
CREATE TABLE "StudentTheoryCreditFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "creditId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "storedPath" TEXT,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "uploadedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uploadedBySession" TEXT,
    "replacedAt" DATETIME,
    "replaceReason" TEXT,
    "deletedAt" DATETIME,
    CONSTRAINT "StudentTheoryCreditFile_creditId_fkey" FOREIGN KEY ("creditId") REFERENCES "StudentTheoryCredit" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "StudentTheoryCreditFile_creditId_idx" ON "StudentTheoryCreditFile"("creditId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentTheoryCreditFile_creditId_version_key" ON "StudentTheoryCreditFile"("creditId", "version");
