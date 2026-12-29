#!/bin/bash
# Vercel「Ignored Build Step」（vercel.json ignoreCommand）：exit 0＝跳過這次部署、exit 1＝照常 build。
# 2026-12-29 Vercel 通知 Function Storage 用滿 10 GB（Hobby），超過會擋新部署；只改交接紀錄、文件、本機腳本的推送不需要部署。
# 跟「上次成功部署的 commit」（VERCEL_GIT_PREVIOUS_SHA，只在有設 Ignored Build Step 時才有）比，
# 不是只比最後一個 commit——一次推多個 commit 時才不會漏掉前面的程式改動。拿不到或淺層 clone 找不到該 commit 一律照常 build。
PREV="$VERCEL_GIT_PREVIOUS_SHA"
if [ -z "$PREV" ] || ! git cat-file -e "${PREV}^{commit}" 2>/dev/null; then
  echo "沒有可比較的上次部署 commit，照常 build"
  exit 1
fi
if git diff --quiet "$PREV" HEAD -- . ':(exclude)PROGRESS.md' ':(exclude)PROGRESS-ARCHIVE.md' ':(exclude)docs' ':(exclude)scripts' ':(exclude)*.md'; then
  echo "自 ${PREV} 以來只改了交接紀錄／文件／本機腳本，跳過部署"
  exit 0
fi
echo "有程式改動，照常 build"
exit 1
