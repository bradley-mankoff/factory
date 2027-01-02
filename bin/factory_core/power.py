"""The Mac's power, as `pmset -g batt` gives it, and its sleep during a check."""
import re
import time
from typing import NamedTuple, Optional

from factory_core.reads import run_bounded

LOW_PERCENT = 20
PMSET_SECONDS = 10.0


class Power(NamedTuple):
    percent: Optional[int]
    """The battery's charge, or None on a Mac without one."""
    connected: bool

    @property
    def low(self):
        """Whether no power is connected and the battery is under 20%."""
        return not self.connected and self.percent < LOW_PERCENT


def read():
    """The Mac's power, or None when pmset does not say. A Mac without a battery counts as connected."""
    try:
        answer = run_bounded(["pmset", "-g", "batt"], default_timeout=PMSET_SECONDS)
    except OSError:
        return None
    if answer is None or answer.returncode != 0:
        return None
    source = re.match(r"Now drawing from '(.+)'", answer.stdout)
    if not source:
        return None
    charge = re.search(r"InternalBattery.*?(\d+)%", answer.stdout)
    percent = int(charge[1]) if charge else None
    connected = source[1] != "Battery Power"
    return Power(percent, connected) if connected or percent is not None else None


def battery_low():
    """Whether no power is connected and the battery is under 20%. False when pmset does not say."""
    power = read()
    return power is not None and power.low


def _asleep_seconds():
    """The seconds the Mac has slept since it started: CLOCK_MONOTONIC counts them on macOS and
    CLOCK_UPTIME_RAW does not."""
    return time.clock_gettime(time.CLOCK_MONOTONIC) - time.clock_gettime(time.CLOCK_UPTIME_RAW)


def run_past_sleep(run_once, say):
    """Runs a check, and again for as long as it fails after the Mac slept during it, because what slept
    with the Mac counts as too slow though nothing is wrong with the work. A pass stands, and so does
    the end of a check a signal stopped.

    `run_once()` runs it and gives its exit status, negative for a signal that killed it, and whether
    the caller itself was stopped by one. `say(line)` records why it is run again. Returns the last
    run's two answers.
    """
    while True:
        before = _asleep_seconds()
        status, stopped = run_once()
        slept = _asleep_seconds() - before
        if status <= 0 or stopped or slept < 1:
            return status, stopped
        say(f"the Mac slept {slept:.0f} seconds during the check, which failed, so it is run again")
