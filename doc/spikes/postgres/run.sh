#!/bin/sh
# Runs the four persistence proofs against one PostgreSQL instance.
# Usage: ./run.sh            (N=2000 subscriptions/events, W=8 concurrent workers)
#        N=10000 W=16 ./run.sh
set -eu
cd "$(dirname "$0")"

N=${N:-2000}
W=${W:-8}
FAILED=0

q() {
  user=$1 db=$2
  shift 2
  docker compose exec -T db psql -X -q -At -v ON_ERROR_STOP=1 -U "$user" -d "$db" "$@"
}

check() {
  if [ "$2" = "$3" ]; then
    echo "PASS  $1: $2"
  else
    echo "FAIL  $1: got $2, want $3"
    FAILED=1
  fi
}

ms() { date +%s%3N; }

docker compose up -d --wait >/dev/null 2>&1

echo "== 1. Isolation: one database and one user per service"
out=$(q auth_svc hook_db -c 'SELECT 1' 2>&1 || true)
case $out in
  *"permission denied for database"*) check "auth_svc connects to hook_db" refused refused ;;
  *) check "auth_svc connects to hook_db" "$out" refused ;;
esac
check "hook_svc connects to hook_db" "$(q hook_svc hook_db -c 'SELECT 1')" 1

claim() {
  mode=$1 flag=$2
  q hook_svc hook_db -v n="$N" -f /sql/scheduler.sql
  start=$(ms)
  i=1
  while [ "$i" -le "$W" ]; do
    q hook_svc hook_db -c "CALL claim_loop('w$i', $flag)" &
    i=$((i + 1))
  done
  wait
  took=$(($(ms) - start))
  dup=$(q hook_svc hook_db -c 'SELECT count(*) - count(DISTINCT sub_id) FROM claims')
  total=$(q hook_svc hook_db -c 'SELECT count(DISTINCT sub_id) FROM claims')
  echo "      $mode: $N subscriptions, $W workers, ${took} ms, $dup duplicate claims"
  [ "$total" = "$N" ] || { echo "FAIL  $mode: only $total of $N subscriptions claimed"; FAILED=1; }
  LAST_DUP=$dup
}

echo "== 2. Scheduler: $W hook-service replicas claim $N due subscriptions"
claim naive false
naive_dup=$LAST_DUP
claim "skip locked" true
check "duplicate claims with FOR UPDATE SKIP LOCKED" "$LAST_DUP" 0
if [ "$naive_dup" -gt 0 ]; then
  echo "PASS  naive version duplicates claims: $naive_dup (the lock is what prevents it)"
else
  echo "NOTE  naive version produced no duplicate this time (race not hit)"
fi

echo "== 3. Dedup + outbox: $W replicas receive the same $N events"
q hook_svc hook_db -f /sql/dedup.sql
start=$(ms)
i=1
while [ "$i" -le "$W" ]; do
  q hook_svc hook_db -c "CALL deliver_events($N)" &
  i=$((i + 1))
done
wait
took=$(($(ms) - start))
echo "      $((N * W)) deliveries in ${took} ms"
check "outbox messages (one per distinct event)" "$(q hook_svc hook_db -c 'SELECT count(*) FROM outbox')" "$N"
check "distinct events in outbox" "$(q hook_svc hook_db -c "SELECT count(DISTINCT payload->>'eventKey') FROM outbox")" "$N"

echo "== 4. A finished run cannot be rewritten"
q run_svc run_db -f /sql/immutability.sql
q run_svc run_db -c "UPDATE runs SET status = 'succeeded', finished_at = now() WHERE id = 1"
check "finishing a running run" "$(q run_svc run_db -c 'SELECT status FROM runs WHERE id = 1')" succeeded
out=$(q run_svc run_db -c "UPDATE runs SET status = 'failed' WHERE id = 1" 2>&1 || true)
case $out in
  *"cannot be changed"*) check "rewriting a finished run" refused refused ;;
  *) check "rewriting a finished run" "$out" refused ;;
esac
out=$(q run_svc run_db -c 'DELETE FROM runs WHERE id = 1' 2>&1 || true)
case $out in
  *"cannot be changed"*) check "deleting a finished run" refused refused ;;
  *) check "deleting a finished run" "$out" refused ;;
esac

[ "$FAILED" -eq 0 ] && echo "== all checks passed" || { echo "== some checks failed"; exit 1; }
