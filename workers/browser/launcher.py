import asyncio
import os
import signal
import sys
import time
from pathlib import Path

os.environ['ANONYMIZED_TELEMETRY'] = 'false'

sys.path.insert(0, str(Path(__file__).resolve().parent))
from worker_logging import log_event


def bundled_browser_path() -> str | None:
    name = 'chrome-headless-shell.exe' if sys.platform == 'win32' else 'chrome-headless-shell'
    bundled = Path(__file__).resolve().parent / 'chromium'
    return next((str(path) for path in bundled.glob(f'**/{name}') if path.is_file()), None)


async def main(profile: str) -> None:
    started = time.monotonic()
    fields = {
        'session': os.environ.get('GOALLEAD_WORKER_SESSION'),
        'executionId': os.environ.get('GOALLEAD_WORKER_EXECUTION_ID'),
    }
    log_event('launcher', 'worker.start', **fields)
    completed = False
    browser = None
    try:
        import browser_harness  # Preflight the CLI dependency before any user code runs.
        from browser_use import Browser
        from browser_use.browser.watchdogs.local_browser_watchdog import LocalBrowserWatchdog

        # browser-use 0.13.14 skips its installer when given an explicit executable.
        # https://docs.browser-use.com/open-source/customize/browser/basics
        executable_path = bundled_browser_path() or LocalBrowserWatchdog._find_installed_browser_path()
        if executable_path is None:
            raise RuntimeError('Chromium 未安装，请先运行：uv run --project workers/browser browser-use install')
        browser = Browser(headless=True, user_data_dir=profile, executable_path=executable_path)
        stopped = asyncio.Event()
        loop = asyncio.get_running_loop()
        for name in (signal.SIGTERM, signal.SIGINT):
            loop.add_signal_handler(name, stopped.set)
        await browser.start()
        if not browser.cdp_url:
            raise RuntimeError('Browser Use did not return a CDP URL')
        log_event('launcher', 'worker.ready', **fields)
        print(f'GOALLEAD_CDP_URL={browser.cdp_url}', flush=True)
        await stopped.wait()
        completed = True
    except BaseException as error:
        log_event('launcher', 'worker.failed', errorName=type(error).__name__, **fields)
        raise
    finally:
        try:
            if browser is not None:
                await browser.kill()
        finally:
            log_event(
                'launcher',
                'worker.end',
                exitCode=0 if completed else 1,
                ok=completed,
                durationMs=round((time.monotonic() - started) * 1000),
                **fields,
            )


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('usage: launcher.py <isolated-profile-directory>')
    try:
        asyncio.run(main(sys.argv[1]))
    except Exception as error:
        print(f'Browser launcher failed: {error}', file=sys.stderr, flush=True)
        raise SystemExit(1)
