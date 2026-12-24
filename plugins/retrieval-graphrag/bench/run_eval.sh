#!/bin/bash
# Score GraphRAG (eval subset) next to sag2-5126's systems on the same documents.
set -e
cd /home/yuwang8/pkm-wt/graphrag-5126
export LITELLM_LOCAL_MODEL_COST_MAP=True
D=/home/yuwang8/pkm-wt/sag2-5126/data
EV=/home/yuwang8/pkm-wt/official-sag2-5126/plugins/retrieval-sag2/bench/evaluate.py
R=$PWD/runs; S=$R/eval-subset-runs
venv/bin/python bin/gr_query.py retrieve $R/eval $D/queries.json $S/graphrag-local.json --mode local --system graphrag-local
venv/bin/python bin/gr_query.py retrieve $R/eval $D/queries.json $S/graphrag-basic.json --mode basic --system graphrag-basic
python3 bin/fuse.py $S/router-hybrid.json $S/graphrag-local.json $S/hybrid+graphrag.json hybrid+graphrag
for g in gold-v3 usage-weak-v1; do
  python3 $EV --gold $D/$g.json --control $S/e5-base.json --json eval/$g.json \
    --run $S/e5-base.json --run $S/router-lexical.json --run $S/router-hybrid.json --run $S/e5-small.json --run $S/sag2-0.6b.json \
    --run $S/union-0.6b.json --run $S/gte-ce.json --run $S/graphrag-local.json --run $S/graphrag-basic.json --run $S/hybrid+graphrag.json > eval/$g.txt
done
