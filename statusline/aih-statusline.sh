#!/bin/bash
# AI Software House status line wrapper (optional, installed with --statusline).
# 1) feeds the status-line JSON to the local snapshot hook in the background (subscription usage, at most once a minute),
# 2) if the installer found a status line of yours, it is still called afterwards (command stored in config.statuslineChain),
# 3) otherwise prints a small default line. Never fails loudly.
input=$(cat 2>/dev/null)
( printf '%s' "$input" | "{{NODE}}" "{{AIH}}/hooks/statusline-snap.mjs" >/dev/null 2>&1 & )
chain=$("{{NODE}}" -e 'try{const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(c.statuslineChain||"")}catch{}' "{{AIH}}/config.json" 2>/dev/null)
if [ -n "$chain" ]; then
  printf '%s' "$input" | bash -c "$chain"
  exit 0
fi
"{{NODE}}" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const m=(j.model&&(j.model.display_name||j.model.id))||"?";const p=j.context_window&&j.context_window.used_percentage;process.stdout.write(String(m).replace(/^Claude /,"")+(p!=null?" | context "+Math.round(p)+"%":""))}catch{process.stdout.write("?")}})' <<< "$input" 2>/dev/null
exit 0
