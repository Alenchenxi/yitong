-- P6 返工：评论置顶来源（manual=作者手动置顶 / hot=热评自动置顶 / null=未置顶）
ALTER TABLE "comments" ADD COLUMN "pin_source" TEXT;
