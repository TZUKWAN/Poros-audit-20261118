-- ZEUS 个人工作台：工作身份、模式偏好与外壳设置（规范 V1 §3.2/§6/§7/附录A）

CREATE TYPE "WorkStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

CREATE TABLE "Work" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "modeId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" "WorkStatus" NOT NULL DEFAULT 'ACTIVE',
    "conversationId" TEXT,
    "artifactRef" JSONB,
    "viewState" JSONB NOT NULL DEFAULT '{}',
    "draft" TEXT NOT NULL DEFAULT '',
    "stopRequested" BOOLEAN NOT NULL DEFAULT false,
    "lastOpenedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Work_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Work_conversationId_key" ON "Work"("conversationId");
CREATE INDEX "Work_organizationId_modeId_status_lastOpenedAt_idx" ON "Work"("organizationId", "modeId", "status", "lastOpenedAt");
CREATE INDEX "Work_organizationId_createdBy_lastOpenedAt_idx" ON "Work"("organizationId", "createdBy", "lastOpenedAt");
CREATE INDEX "Work_lastOpenedAt_idx" ON "Work"("lastOpenedAt");

CREATE TABLE "ModePreference" (
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "modeId" TEXT NOT NULL,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "pinOrder" INTEGER,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "categoryOverride" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModePreference_pkey" PRIMARY KEY ("organizationId","userId","modeId")
);

CREATE TABLE "ZeusSetting" (
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ZeusSetting_pkey" PRIMARY KEY ("organizationId","userId","key")
);

ALTER TABLE "Work" ADD CONSTRAINT "Work_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
