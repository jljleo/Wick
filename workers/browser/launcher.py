import asyncio
import os
import signal
import sys

os.environ['ANONYMIZED_TELEMETRY'] = 'false'

import browser_harness  # Preflight the CLI dependency before any user code runs.
from browser_use import Browser
from browser_use.browser.watchdogs.local_browser_watchdog import LocalBrowserWatchdog


async def main(profile: str) -> None:
    # browser-use 0.13.14 skips its installer when given an explicit executable.
    # https://docs.browser-use.com/open-source/customize/browser/basics
    executable_path = LocalBrowserWatchdog._find_installed_browser_path()
    if executable_path is None:
        raise RuntimeError('Chromium 未安装，请先运行：uv run --project workers/browser browser-use install')
    browser = Browser(headless=True, user_data_dir=profile, executable_path=executable_path)
    stopped = asyncio.Event()
    loop = asyncio.get_running_loop()
    for name in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(name, stopped.set)
    try:
        await browser.start()
        if not browser.cdp_url:
            raise RuntimeError('Browser Use did not return a CDP URL')
        print(f'GOALLEAD_CDP_URL={browser.cdp_url}', flush=True)
        await stopped.wait()
    finally:
        await browser.kill()


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('usage: launcher.py <isolated-profile-directory>')
    try:
        asyncio.run(main(sys.argv[1]))
    except Exception as error:
        print(f'Browser launcher failed: {error}', file=sys.stderr, flush=True)
        raise SystemExit(1)
