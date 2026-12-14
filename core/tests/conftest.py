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
    db.set_path(tmp_path / "t.db")
    yield
    db.set_path(None)


@pytest.fixture
def ctx():
    from sunday.context import Ctx, State
    from sunday.guard import Turn
    return Ctx(Turn(origin="local"), st=State())
