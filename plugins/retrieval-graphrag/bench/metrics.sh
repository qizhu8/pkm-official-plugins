#!/bin/sh
# vLLM token counters (prompt, generation, requests) for the LLM and embedding servers
for p in 18126 18127; do curl -s 127.0.0.1:$p/metrics | grep -E '^vllm:(prompt_tokens_total|generation_tokens_total|request_success_total)' | awk -v p=$p '{s[$1]+=$2} END{for(k in s) printf "%s %s %s\n", p, k, s[k]}'; done
