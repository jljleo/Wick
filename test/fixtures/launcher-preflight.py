import importlib.abc
import runpy
import sys
import types

import browser_use

mode, launcher = sys.argv[1:3]

class ForbiddenBrowser:
    def __init__(self, *args, **kwargs):
        raise RuntimeError('FORBIDDEN_BROWSER_CONSTRUCTED')

browser_use.Browser = ForbiddenBrowser


class LocalBrowserWatchdog:
    @staticmethod
    def _find_installed_browser_path(channel=None):
        return None


watchdog = types.ModuleType('browser_use.browser.watchdogs.local_browser_watchdog')
watchdog.LocalBrowserWatchdog = LocalBrowserWatchdog
sys.modules[watchdog.__name__] = watchdog

if mode == 'missing-browser':
    pass
elif mode == 'missing-harness':
    class BlockHarness(importlib.abc.MetaPathFinder):
        def find_spec(self, fullname, path=None, target=None):
            if fullname == 'browser_harness':
                raise ModuleNotFoundError("No module named 'browser_harness'")
            return None

    sys.modules.pop('browser_harness', None)
    sys.meta_path.insert(0, BlockHarness())
else:
    raise SystemExit(f'unknown mode: {mode}')

sys.argv = [launcher, 'synthetic-profile']
runpy.run_path(launcher, run_name='__main__')
