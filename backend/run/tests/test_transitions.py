from datetime import UTC, datetime, timedelta

import pytest

from app.models import RunStatus, StepStatus
from app.transitions import (
    StepState,
    StepUpdate,
    earliest,
    merge_step,
    new_step,
    next_run_status,
)

T0 = datetime(2026, 12, 8, 10, 0, tzinfo=UTC)


def at(seconds: float) -> datetime:
    return T0 + timedelta(seconds=seconds)


@pytest.mark.parametrize(
    ("current", "incoming", "expected"),
    [
        (RunStatus.QUEUED, RunStatus.RUNNING, RunStatus.RUNNING),
        (RunStatus.RUNNING, RunStatus.QUEUED, RunStatus.RUNNING),
        (RunStatus.QUEUED, RunStatus.SUCCEEDED, RunStatus.SUCCEEDED),
        (RunStatus.RUNNING, RunStatus.FAILED, RunStatus.FAILED),
        (RunStatus.SUCCEEDED, RunStatus.RUNNING, RunStatus.SUCCEEDED),
        (RunStatus.SUCCEEDED, RunStatus.QUEUED, RunStatus.SUCCEEDED),
        (RunStatus.FAILED, RunStatus.SUCCEEDED, RunStatus.FAILED),
        (RunStatus.CANCELLED, RunStatus.CANCELLED, RunStatus.CANCELLED),
    ],
)
def test_run_status_only_moves_forward(current, incoming, expected) -> None:
    assert next_run_status(current, incoming) == expected


def test_started_at_keeps_the_earliest_value() -> None:
    assert earliest(None, at(5)) == at(5)
    assert earliest(at(5), at(1)) == at(1)
    assert earliest(at(1), at(5)) == at(1)


def pending(attempt: int = 0, status: str = StepStatus.PENDING) -> StepState:
    return StepState(status, attempt, [], [], False, None, None, None)


def started(attempt: int = 1, seconds: float = 1) -> StepUpdate:
    return StepUpdate(status=StepStatus.RUNNING, attempt=attempt, started_at=at(seconds))


def completed(
    attempt: int = 1, status: str = StepStatus.SUCCEEDED, seconds: float = 2
) -> StepUpdate:
    return StepUpdate(
        status=status,
        attempt=attempt,
        started_at=at(seconds - 1),
        finished_at=at(seconds),
        items_in=[{"content": "hi", "token": "***"}],
        items_out=[{"messageId": "42"}] if status == StepStatus.SUCCEEDED else [],
        truncated=True,
        error=None if status == StepStatus.SUCCEEDED else {"code": "TIMEOUT"},
    )


def test_pending_step_runs_then_completes() -> None:
    step = merge_step(pending(), started())
    assert (step.status, step.attempt, step.started_at) == (StepStatus.RUNNING, 1, at(1))

    step = merge_step(step, completed())
    assert step.status == StepStatus.SUCCEEDED
    assert step.items_out == [{"messageId": "42"}]
    assert step.truncated is True
    assert step.finished_at == at(2)


def test_late_step_started_does_not_undo_completion() -> None:
    done = merge_step(pending(), completed())
    assert merge_step(done, started()) == done


def test_skipped_step_takes_its_real_state() -> None:
    step = merge_step(pending(status=StepStatus.SKIPPED), completed(status=StepStatus.FAILED))
    assert step.status == StepStatus.FAILED
    assert step.error == {"code": "TIMEOUT"}


def test_lower_attempt_is_ignored() -> None:
    second = merge_step(pending(), started(attempt=2, seconds=10))
    assert merge_step(second, completed(attempt=1)) == second
    assert merge_step(second, started(attempt=1)) == second


def test_higher_attempt_resets_the_step() -> None:
    failed = merge_step(pending(), completed(status=StepStatus.FAILED))
    retry = merge_step(failed, started(attempt=2, seconds=10))
    assert retry == StepState(StepStatus.RUNNING, 2, [], [], False, None, at(10), None)


def test_higher_attempt_completion_replaces_previous_one() -> None:
    failed = merge_step(pending(), completed(status=StepStatus.FAILED))
    step = merge_step(failed, completed(attempt=2, seconds=20))
    assert (step.status, step.attempt, step.error) == (StepStatus.SUCCEEDED, 2, None)
    assert step.finished_at == at(20)


def test_duplicate_events_change_nothing() -> None:
    running = merge_step(pending(), started())
    assert merge_step(running, started()) == running
    done = merge_step(running, completed())
    assert merge_step(done, completed()) == done


def test_first_completion_of_an_attempt_wins() -> None:
    done = merge_step(pending(), completed(status=StepStatus.SUCCEEDED))
    assert merge_step(done, completed(status=StepStatus.FAILED)) == done


def test_step_first_seen_through_a_step_event() -> None:
    assert new_step(started(attempt=1)).status == StepStatus.RUNNING
    step = new_step(completed(attempt=3))
    assert (step.status, step.attempt) == (StepStatus.SUCCEEDED, 3)
