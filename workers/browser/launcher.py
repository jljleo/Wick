import asyncio
import os
import signal
import sys

os.environ['ANONYMIZED_TELEMETRY'] = 'false'

from browser_use import Browser


async def main(profile: str) -> None:
    browser = Browser(headless=True, user_data_dir=profile)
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
