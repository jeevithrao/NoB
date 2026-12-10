import json
import sys
from pathlib import Path
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from audit_gate import main


def report(path, **overrides):
    counts = dict(info=0, low=0, moderate=0, high=0, critical=0)
    counts.update(overrides)
    path.write_text(json.dumps({'metadata': {'vulnerabilities': dict(counts, total=sum(counts.values()))}}))
    return str(path)


def test_clean(tmp_path):
    assert main([report(tmp_path/'all'), report(tmp_path/'prod')]) == 0


def test_critical_dev_blocks(tmp_path):
    assert main([report(tmp_path/'all', critical=1), report(tmp_path/'prod')]) == 1


def test_high_production_blocks(tmp_path):
    assert main([report(tmp_path/'all', high=2), report(tmp_path/'prod', high=1)]) == 1


def test_high_dev_reported_not_automatic_block(tmp_path):
    assert main([report(tmp_path/'all', high=2), report(tmp_path/'prod')]) == 0


def test_inconsistent_reports_block(tmp_path):
    assert main([report(tmp_path/'all'), report(tmp_path/'prod', moderate=1)]) == 1


@pytest.mark.parametrize('invalid', ['{', '{}', '{"error":{"code":"ENOTFOUND"}}', '{"metadata":{"vulnerabilities":{"total":0}}}'])
def test_missing_or_error_report_never_passes(tmp_path, invalid):
    path = tmp_path/'bad'; path.write_text(invalid)
    assert main([str(path), report(tmp_path/'prod')]) == 2


def test_bad_total(tmp_path):
    path = Path(report(tmp_path/'all'))
    data = json.loads(path.read_text()); data['metadata']['vulnerabilities']['total'] = 1
    path.write_text(json.dumps(data))
    assert main([str(path), report(tmp_path/'prod')]) == 2


def test_missing_file(tmp_path):
    assert main([str(tmp_path/'missing'), report(tmp_path/'prod')]) == 2
