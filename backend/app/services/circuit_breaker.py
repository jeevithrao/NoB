"""Small per-process circuit breaker for read-only remote operations.

State updates contain no awaits; use from a single asyncio event loop per
worker. No retries, no shared state or effect on mutation reconciliation.
"""
import time
from collections.abc import Callable


class CircuitOpen(RuntimeError):
    """The remote read is temporarily suppressed."""


class ReadCircuitBreaker:
    def __init__(self, *, threshold: int = 5, cooldown: float = 30,
                 clock: Callable[[], float] = time.monotonic):
        if threshold < 1 or cooldown <= 0:
            raise ValueError("Invalid breaker configuration")
        self.threshold = threshold
        self.cooldown = cooldown
        self.clock = clock
        self.failures = 0
        self.open_until = None
        self.probing = False
        self.generation = 0

    def acquire(self) -> int:
        if self.open_until is not None:
            if self.clock() < self.open_until or self.probing:
                raise CircuitOpen("Provider read temporarily unavailable")
            self.probing = True
        return self.generation

    def _open(self):
        self.generation += 1
        self.open_until = self.clock() + self.cooldown
        self.probing = False

    def success(self, generation: int):
        if generation != self.generation:
            return
        if self.probing:
            self.generation += 1
        self.open_until = None
        self.probing = False
        self.failures = 0

    def failure(self, generation: int):
        if generation != self.generation:
            return
        self.failures += 1
        if self.probing or self.failures >= self.threshold:
            self._open()

    def abandon(self, generation: int):
        # Cancelled half-open probes must never permanently lock the breaker.
        if generation == self.generation and self.probing:
            self._open()
