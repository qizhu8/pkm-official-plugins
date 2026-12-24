#!/bin/bash
# usage: index.sh <run-name> [method=standard|fast] -- copies template into runs/<run>, indexes, records time + tokens
set -e
cd /home/yuwang8/pkm-wt/graphrag-5126
R=runs/$1; M=${2:-standard}
cp -rn template/prompts $R/ ; cp template/settings.yaml $R/settings.yaml
export LITELLM_LOCAL_MODEL_COST_MAP=True TIKTOKEN_CACHE_DIR=/home/yuwang8/pkm-wt/graphrag-5126/tiktoken HF_HUB_OFFLINE=1
bin/metrics.sh > $R/metrics-before.txt
S=$(date +%s.%N)
venv/bin/graphrag index --root $R --method $M > $R/index-$M.log 2>&1
E=$(date +%s.%N)
bin/metrics.sh > $R/metrics-after.txt
echo "{\"run\":\"$1\",\"method\":\"$M\",\"seconds\":$(echo "$E - $S" | bc)}" > $R/index-$M.json
cat $R/index-$M.json
