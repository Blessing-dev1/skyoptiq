"""Deterministic validation and development-only API abuse limits."""
from collections import defaultdict, deque
from datetime import date, datetime, timezone
from math import isfinite
from threading import Lock
from time import monotonic
import re


def validate_dates(depart, returning=None, today=None):
    today = today or datetime.now(timezone.utc).date()
    def parse(value):
        if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            raise ValueError("Use dates in YYYY-MM-DD format.")
        try:
            return date.fromisoformat(value)
        except ValueError:
            raise ValueError("Enter a valid calendar date.") from None
    start = parse(depart)
    if start < today:
        raise ValueError("Departure date must not be in the past.")
    if returning is not None and parse(returning) < start:
        raise ValueError("Return date must be on or after departure.")
    return start


def validate_route(origin, destination, depart, returning=None, passengers=1, today=None):
    for code in (origin, destination):
        if not isinstance(code, str) or not re.fullmatch(r"[A-Za-z]{3}", code.strip()):
            raise ValueError("Choose valid three-letter airport codes.")
    if origin.strip().upper() == destination.strip().upper():
        raise ValueError("Departure and arrival airports must differ.")
    if not isinstance(passengers, int) or not 1 <= passengers <= 9:
        raise ValueError("Passenger count must be between 1 and 9.")
    validate_dates(depart, returning, today)


def valid_price(value):
    try:
        return isfinite(float(value)) and float(value) > 0
    except (ValueError, TypeError, OverflowError):
        return False


def is_test_token(token):
    return isinstance(token, str) and token.startswith("duffel_test_") and len(token) > len("duffel_test_")


def budget_filter(flights, budget, passengers):
    # The provider's group-price basis has not yet been verified in live testing.
    # Do not silently compare a group budget with an unverified price basis.
    priced = [f for f in flights if valid_price(f.get("price"))]
    if budget is None:
        return priced, 0, None
    if passengers != 1:
        return priced, 0, "Budget filter not applied to group fares; confirm the provider's total and per-person price."
    over = sum(float(f["price"]) > budget for f in priced)
    return [f for f in priced if float(f["price"]) <= budget], over, None


class WindowLimiter:
    """Bounded, per-process rolling window. Not a substitute for shared edge limits."""
    def __init__(self, per_client=20, total=100, seconds=60, clock=monotonic):
        self.per_client, self.total, self.seconds, self.clock = per_client, total, seconds, clock
        self.clients = defaultdict(deque)
        self.all = deque()
        self.lock = Lock()

    def allow(self, identity):
        with self.lock:
            now = self.clock()
            cutoff = now - self.seconds
            while self.all and self.all[0] <= cutoff:
                self.all.popleft()
            for key, bucket in list(self.clients.items()):
                while bucket and bucket[0] <= cutoff:
                    bucket.popleft()
                if not bucket:
                    del self.clients[key]
            if len(self.all) >= self.total:
                return False
            bucket = self.clients[identity]
            if len(bucket) >= self.per_client:
                return False
            bucket.append(now)
            self.all.append(now)
            return True
