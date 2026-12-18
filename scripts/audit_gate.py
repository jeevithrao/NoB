"""Fail closed if npm audit reports are unavailable or critical/high gates fail."""
import json
import sys
from pathlib import Path

LEVELS = ('info', 'low', 'moderate', 'high', 'critical')


def load_counts(path):
    doc = json.loads(Path(path).read_text(encoding='utf-8'))
    if not isinstance(doc, dict) or 'error' in doc:
        raise ValueError('npm audit returned an error rather than a vulnerability report')
    counts = doc['metadata']['vulnerabilities']
    for level in LEVELS + ('total',):
        if type(counts[level]) is not int or counts[level] < 0:
            raise ValueError(f'invalid vulnerability count: {level}')
    if counts['total'] != sum(counts[k] for k in LEVELS):
        raise ValueError('inconsistent vulnerability totals')
    return counts


def evaluate(full, production):
    failures = []
    if any(production[k] > full[k] for k in LEVELS):
        failures.append('Production counts exceed full audit; repeat audit on same lockfile.')
    if full['critical']:
        failures.append('Critical vulnerability in full dependency tree.')
    if production['high'] or production['critical']:
        failures.append('High or critical vulnerability in production dependencies.')
    return failures


def main(argv):
    if len(argv) != 2:
        print('Usage: audit_gate.py FULL.json PRODUCTION.json', file=sys.stderr)
        return 2
    try:
        full, prod = map(load_counts, argv)
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f'AUDIT UNVERIFIED: {e}', file=sys.stderr)
        return 2
    print('Full audit:', full)
    print('Production dependency audit:', prod)
    failures = evaluate(full, prod)
    for failure in failures:
        print('BLOCK:', failure)
    if failures:
        return 1
    print('PASS: defined severity gate; review remaining findings before release.')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
