import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from worker_logging import log_event


def run() -> int:
    started = time.monotonic()
    fields = {
        'session': os.environ.get('GOALLEAD_WORKER_SESSION'),
        'executionId': os.environ.get('GOALLEAD_WORKER_EXECUTION_ID'),
    }
    log_event('browser_use_cli', 'worker.start', **fields)
    exit_code = 1
    try:
        from browser_use.cli import main

        result = main()
        exit_code = 0 if result is None else int(result)
        return exit_code
    except SystemExit as error:
        exit_code = 0 if error.code is None else error.code if isinstance(error.code, int) else 1
        raise
    except BaseException as error:
        log_event('browser_use_cli', 'worker.failed', errorName=type(error).__name__, **fields)
        raise
    finally:
        log_event(
            'browser_use_cli',
            'worker.end',
            exitCode=exit_code,
            ok=exit_code == 0,
            durationMs=round((time.monotonic() - started) * 1000),
            **fields,
        )


if __name__ == '__main__':
    raise SystemExit(run())
