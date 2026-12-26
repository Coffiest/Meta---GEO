-- 「できるようになったこと」のお知らせを、どこまで見たか(apps/web/src/data/notices.ts の番号)。
ALTER TABLE "User" ADD COLUMN "noticeSeen" INTEGER NOT NULL DEFAULT 0;
