import json
import os
from datetime import datetime, timezone
from typing import Any


def log_event(entry_point: str, event: str, **fields: Any) -> None:
    path = os.environ.get('GOALLEAD_LOG_FILE')
    if not path:
        return
    record: dict[str, Any] = {
        'service': 'browser-worker',
        'entryPoint': entry_point,
        'event': event,
        'time': datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z'),
    }
    record.update({key: value for key, value in fields.items() if value is not None})
    try:
        with open(path, 'a', encoding='utf-8') as output:
            output.write(json.dumps(record, ensure_ascii=False, separators=(',', ':')) + '\n')
    except OSError:
        # Logging must not change browser execution or its visible result.
        pass
