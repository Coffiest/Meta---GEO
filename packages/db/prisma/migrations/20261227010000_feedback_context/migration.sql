-- 棋譜解析の解説の報告(kind = "review")で、ハンドの記録と台詞を一緒に残す。
ALTER TABLE "Feedback" ADD COLUMN "context" JSONB;
