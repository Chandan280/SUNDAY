import os
import tempfile
from pathlib import Path

_TMP = tempfile.mkdtemp(prefix="sunday-test-")
os.environ["SUNDAY_HOME"] = _TMP
os.environ["SUNDAY_NO_KEYCHAIN"] = "1"

import pytest  # noqa: E402

from sunday import db  # noqa: E402


@pytest.fixture(autouse=True)
def fresh_db(tmp_path):
    from sunday import config
    sp = config.SETTINGS_PATH
    saved = sp.read_bytes() if sp.exists() else None
    db.set_path(tmp_path / "t.db")
    yield
    db.set_path(None)
    if saved is None:
        sp.unlink(missing_ok=True)
    else:
        sp.write_bytes(saved)


@pytest.fixture
def ctx():
    from sunday.context import Ctx, State
    from sunday.guard import Turn
    return Ctx(Turn(origin="local"), st=State())
