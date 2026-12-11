#!/usr/bin/env bash
# 种子内容一键导入线上库：SSH 隧道直连生产 Postgres / MinIO，无需 SFTP / docker cp。
# 前置：本机 ~/.ssh/config 已配置 yitong-seed 别名（RSA key 免密，PubkeyAcceptedAlgorithms +ssh-rsa）。
# 用法：bash scripts/seed-import-remote.sh [--dry-run] [--json <seed JSON 路径>] [--fix <pairs.json>]
#   --fix：种子内容精确修数模式——pairs.json 为 [{"old":"库内旧内容","new":"JSON 新内容"}]，
#     按 content 精确匹配 UPDATE（不删行；限种子夹具账号；前置校验不过全部中止零写入），
#     修完自动跑幂等 dry-run + 9 项只读验证；追加 --dry-run 则修数本身也不写库。
#   默认 JSON=scripts/seed-content-daily.json；--dry-run 只查重不写库。
# 凭证：运行时从 yitong-server 容器 printenv 取生产环境变量（seed 脚本 readEnv 中 process.env 优先），
#   仅经 SSH 传输、不落本地文件；DATABASE_URL 本地改写为隧道地址。
set -euo pipefail
cd "$(dirname "$0")/.." # apps/server

HOST_ALIAS=yitong-seed
CONTAINER=yitong-server
LDB=15432
LMINIO=19000
JSON=seed-content-daily.json
DRY=()
FIX_PAIRS=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=(--dry-run) ;;
    --json) JSON=$2; shift ;;
    --fix) FIX_PAIRS=$2; shift ;;
    *) echo "未知参数 $1"; exit 2 ;;
  esac
  shift
done

TUNNEL_PID=""
# MSYS kill 可能杀不掉 Windows 侧 ssh，按监听端口兜底 taskkill
cleanup() {
  [ -n "$TUNNEL_PID" ] && kill "$TUNNEL_PID" 2>/dev/null || true
  for port in "$LDB" "$LMINIO"; do
    for wp in $(netstat -ano | grep "127\.0\.0\.1:$port " | awk '$NF ~ /LISTENING/ {print $NF}' | sort -u); do
      taskkill //F //PID "$wp" >/dev/null 2>&1 || true
    done
  done
}
trap cleanup EXIT

echo "[import] 建立 SSH 隧道 $HOST_ALIAS 127.0.0.1:$LDB->5432, 127.0.0.1:$LMINIO->9000"
ssh -N -L "127.0.0.1:$LDB:127.0.0.1:5432" -L "127.0.0.1:$LMINIO:127.0.0.1:9000" \
  -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 "$HOST_ALIAS" &
TUNNEL_PID=$!
sleep 3
kill -0 "$TUNNEL_PID" 2>/dev/null || { echo "[import] 隧道启动失败"; exit 1; }

# printenv VAR 按参数顺序输出裸值（缺变量时跳过该行），按行取值
ENV_OUT=$(ssh "$HOST_ALIAS" "docker exec $CONTAINER printenv DATABASE_URL MINIO_BUCKET MINIO_PUBLIC_URL MINIO_USE_SSL MINIO_ACCESS_KEY MINIO_SECRET_KEY")
IFS=$'\n' read -r -d '' -a ENV_LINES <<< "$ENV_OUT"$'\0' || true
if [ "${#ENV_LINES[@]}" -ne 6 ]; then echo "[import] 容器环境变量缺失（取到 ${#ENV_LINES[@]} 个，需 6 个）"; exit 1; fi
PROD_DB="${ENV_LINES[0]}"
PROD_BUCKET="${ENV_LINES[1]}"
PROD_PUBLIC="${ENV_LINES[2]}"
PROD_SSL="${ENV_LINES[3]}"
PROD_AK="${ENV_LINES[4]}"
PROD_SK="${ENV_LINES[5]}"
[ -n "$PROD_DB" ] && [ -n "$PROD_AK" ] && [ -n "$PROD_SK" ] || { echo "[import] 容器环境变量缺失"; exit 1; }

# 生产 DATABASE_URL 改写为隧道地址（凭证不变，仅替换 host:port）
LOCAL_DB=$(node -e '
const u = process.argv[1];
const m = u.match(/^(postgresql:\/\/[^:/@]+:[^@]+)@[^:/@]+(:\d+)?(\/.*)$/);
if (!m) { console.error("DATABASE_URL 解析失败"); process.exit(1); }
console.log(m[1] + "@127.0.0.1:" + process.argv[2] + m[3]);
' "$PROD_DB" "$LDB")

if [ -n "$FIX_PAIRS" ]; then
  echo "[fix] 种子内容精确修数 pairs=$FIX_PAIRS ${DRY[*]:-}"
  DATABASE_URL="$LOCAL_DB" \
  node scripts/seed-fix-content.mjs "$FIX_PAIRS" --json "scripts/$JSON" ${DRY[@]:-} || exit 1
  echo "[fix] 修后幂等 dry-run + 只读验证"
  DATABASE_URL="$LOCAL_DB" \
  MINIO_ENDPOINT="127.0.0.1:$LMINIO" \
  MINIO_BUCKET="$PROD_BUCKET" \
  MINIO_PUBLIC_URL="$PROD_PUBLIC" \
  MINIO_USE_SSL="$PROD_SSL" \
  MINIO_ACCESS_KEY="$PROD_AK" \
  MINIO_SECRET_KEY="$PROD_SK" \
  node scripts/seed-community-content.mjs --json "$JSON" --dry-run
  DATABASE_URL="$LOCAL_DB" node scripts/seed-verify-remote.mjs "scripts/$JSON"
  echo "[fix] 完成"
  exit 0
fi
echo "[import] 运行种子脚本 json=$JSON ${DRY[*]:-}"
DATABASE_URL="$LOCAL_DB" \
MINIO_ENDPOINT="127.0.0.1:$LMINIO" \
MINIO_BUCKET="$PROD_BUCKET" \
MINIO_PUBLIC_URL="$PROD_PUBLIC" \
MINIO_USE_SSL="$PROD_SSL" \
MINIO_ACCESS_KEY="$PROD_AK" \
MINIO_SECRET_KEY="$PROD_SK" \
node scripts/seed-community-content.mjs --json "$JSON" "${DRY[@]:-}"

if [ "${#DRY[@]}" -eq 0 ]; then
  echo "[import] 线上库只读验证"
  DATABASE_URL="$LOCAL_DB" node scripts/seed-verify-remote.mjs "scripts/$JSON"
fi
echo "[import] 完成"
