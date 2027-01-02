# Every suite, six at a time unless JOBS says otherwise. Expects a fresh `ENGINES=/moteurs bun run site`.
cd "$(dirname "$0")/.."
L=$(mktemp -d); export L
printf '%s\n' ui/useful.test.ts ui/talk.test.ts ui/long.test.ts ui/live.test.ts ui/spacing.test.ts ui/coach.test.ts ui/parent.test.ts ui/plans.test.ts ui/first.test.ts ui/girl.test.ts ui/docs.test.ts ui/news.test.ts ui/update.test.ts ui/tiles.test.ts ui/colours.test.ts ui/practice.test.ts ui/install.test.ts ui/demo.test.ts ui/access.test.ts ui/letter.test.ts ui/excel.test.ts ui/consent.test.ts ui/move.test.ts ui/android.test.ts installer site api/box.test.ts api/api.test.ts api/push.test.ts api/files.test.ts api/talk.test.ts api/excel.test.ts api/erase.test.ts api/move.test.ts unit \
  | xargs -P "${JOBS:-6}" -I{} sh -c 'f={}; bun test test/$f > "$L/$(echo $f | tr / _).log" 2>&1 || echo "ECHEC $f"'
grep -hE "^ *[0-9]+ (pass|fail)" "$L"/*.log | awk '{n[$2]+=$1} END {for (k in n) print k, n[k]}'
grep -hE -B12 -A12 "^[A-Za-z]*[Ee]rror" "$L"/*.log | head -120; grep -h "(fail)" "$L"/*.log
! grep -q "(fail)" "$L"/*.log
