"""The Mac's power, as `pmset -g batt` gives it."""
import re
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
