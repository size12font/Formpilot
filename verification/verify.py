#!/usr/bin/env python3
"""Run the project's three documented checks and retain evidence, including failures."""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time
import uuid

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent


def execute(step: dict, evidence: Path) -> dict:
    command = [str(value).replace('{python}', sys.executable).replace('{evidence}', str(evidence)) for value in step['command']]
    env = os.environ.copy()
    env.update(step.get('env', {}))
    env.update(VERIFY_EVIDENCE=str(evidence), PYTHONDONTWRITEBYTECODE='1', CI='1')
    logfile = evidence / (step['id'] + '.log')
    started = time.monotonic()
    result = {'id': step['id'], 'name': step['name'], 'level': step.get('level', 'setup'), 'command': command, 'log': str(logfile)}
    try:
        with logfile.open('w') as log:
            process = subprocess.Popen(command, cwd=ROOT / step.get('cwd', '.'), env=env,
                                       stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
            try:
                code = process.wait(timeout=step.get('timeout', 600))
            except (subprocess.TimeoutExpired, KeyboardInterrupt) as error:
                try:
                    os.killpg(process.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    try:
                        os.killpg(process.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    process.wait()
                result['status'] = 'failed'
                result['reason'] = 'Check timed out or was interrupted; its process group was stopped.'
                code = 130 if isinstance(error, KeyboardInterrupt) else 124
        result['exit_code'] = code
        result.setdefault('status', 'passed' if code == 0 else 'blocked' if code == 2 else 'failed')
        output = logfile.read_text(errors='replace')
        if code == 0 and step.get('success_pattern') and not re.search(step['success_pattern'], output):
            result.update(status='failed', reason='Expected execution evidence was absent; zero selected tests cannot pass.')
    except (FileNotFoundError, PermissionError) as error:
        result.update(status='blocked', reason=str(error))
        logfile.write_text(str(error) + '\n')
    result['seconds'] = round(time.monotonic() - started, 2)
    print(f"{result['status'].upper()}: {step['name']} ({result['seconds']}s)", flush=True)
    if result['status'] != 'passed':
        print(f'  Evidence: {logfile}', flush=True)
    return result


def main() -> int:
    config = json.loads((HERE / 'journeys.json').read_text())
    parser = argparse.ArgumentParser(description=config['project'] + ' verification')
    parser.add_argument('--list', action='store_true', help='Describe checks without running them.')
    parser.add_argument('--only', choices=[step['id'] for step in config['journeys']])
    args = parser.parse_args()
    if args.list:
        print(json.dumps(config, indent=2, ensure_ascii=False))
        return 0
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + uuid.uuid4().hex[:6]
    evidence = HERE / 'evidence' / stamp
    evidence.mkdir(parents=True)
    summary = {'project': config['project'], 'started_at': stamp, 'scope': config['scope'],
               'limitations': config.get('limitations', []), 'setup': [], 'journeys': []}
    selected = [step for step in config['journeys'] if not args.only or step['id'] == args.only]
    for step in config.get('setup', []):
        result = execute(step, evidence)
        summary['setup'].append(result)
        if result['status'] != 'passed':
            summary['journeys'] = [{'id': item['id'], 'name': item['name'], 'level': item['level'],
                                     'status': 'blocked', 'reason': 'Setup did not pass: ' + step['name']} for item in selected]
            break
    else:
        for index, step in enumerate(selected):
            result = execute(step, evidence)
            summary['journeys'].append(result)
            if result.get('exit_code') == 130:
                summary['journeys'].extend({'id': item['id'], 'name': item['name'], 'level': item['level'],
                                            'status': 'blocked', 'reason': 'Run interrupted before this check.'}
                                           for item in selected[index + 1:])
                break
    states = [row['status'] for row in summary['setup'] + summary['journeys']]
    summary['status'] = 'failed' if 'failed' in states else 'blocked' if 'blocked' in states else 'passed'
    (evidence / 'summary.json').write_text(json.dumps(summary, indent=2, ensure_ascii=False) + '\n')
    (HERE / 'evidence' / 'latest.json').write_text(json.dumps(summary, indent=2, ensure_ascii=False) + '\n')
    print(f"{summary['status'].upper()}: {config['project']}\nEvidence: {evidence}")
    if any(row.get('exit_code') == 130 for row in summary['setup'] + summary['journeys']):
        return 130
    return {'passed': 0, 'failed': 1, 'blocked': 2}[summary['status']]


if __name__ == '__main__':
    raise SystemExit(main())
