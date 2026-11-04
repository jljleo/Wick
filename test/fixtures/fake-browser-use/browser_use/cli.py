import os


def main():
    if os.environ.get('FAKE_BROWSER_FAIL') == '1':
        raise RuntimeError('PRIVATE browser detail')
    return int(os.environ.get('FAKE_BROWSER_EXIT_CODE', '0'))
