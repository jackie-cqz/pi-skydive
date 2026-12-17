"""Summarize saved P0 samples or convert a local model report to sanitized CSV."""
import csv
import json
from decimal import Decimal
from pathlib import Path
from statistics import median
import sys

columns = 'i status firstChunk firstText firstLine end lead chunks thinking count reason'.split()
usage = 'input output cacheRead cacheWrite total estimatedUSD'.split()


def export(path):
    runs = json.loads(path.read_text())['runs']
    writer = csv.writer(sys.stdout, lineterminator='\n')
    writer.writerow(columns + usage)
    for row in runs:
        if row['lead'] is not None:
            row['lead'] = round(row['lead'], 2)
        writer.writerow([row[k] for k in columns] + [(row['usage'] or {}).get(k) for k in usage])


def summarize(path):
    with path.open() as f:
        runs = list(csv.DictReader(f))
    valid = sum(r['reason'] == '' and r['count'] == '5' for r in runs)
    early = sum(bool(r['lead']) and Decimal(r['lead']) > 0 for r in runs)
    print(path.name, 'runs', len(runs), 'valid', valid, 'early', early)
    for key in ('firstChunk', 'firstLine', 'end', 'lead'):
        times = [Decimal(r[key]) for r in runs if r[key]]
        if times:
            print(key, 'median', median(times), 'range', min(times), max(times), 'n', len(times))
    for key in ('input', 'output', 'total'):
        print(key, sum(int(r[key]) for r in runs) if all(r[key] for r in runs) else 'unknown')


if __name__ == '__main__':
    if len(sys.argv) == 2:
        export(Path(sys.argv[1]))
    else:
        root = Path(__file__).resolve().parents[2] / 'dist/dev-records/docs/p0'
        for variant in ('plain', 'stop'):
            summarize(root / (variant + '.csv'))
        lines = (root / 'ax.txt').read_text().splitlines()
        samples = [Decimal(line.split()[3]) for line in lines if line.startswith('sample ')]
        if 'PASS fixture' not in lines or len(samples) != 10:
            raise SystemExit('incomplete AX fixture')
        print('AX ms median', median(samples), 'range', min(samples), max(samples), 'n', len(samples))
