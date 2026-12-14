from sunday import routines
from sunday.skillkit import REGISTRY, load_all

load_all()


def test_builtin_routines_use_real_skills(fresh_db):
    for name, r in routines.BUILTIN.items():
        for step in r["steps"]:
            assert step["skill"] in REGISTRY, (name, step["skill"])
            assert REGISTRY[step["skill"]].level in ("L0", "L1"), (name, step["skill"])


def test_triggers_resolve(fresh_db):
    for t, name in [("good morning", "good morning"), ("padhai mode", "study mode"), ("gn sunday", "good night"),
                    ("ghar se nikal raha hoon", "leaving home"), ("coding mode on", "coding mode")]:
        r = routines.find(t)
        assert r and r["name"] == name, t


def test_define_routine_by_voice(fresh_db):
    d = routines.parse_definition("jab main gym time bolun toh gym wale gaane lagao aur 45 min ka timer lagao")
    assert d, d
    name, steps = d[0], d[1]
    assert name == "gym time" and [s["skill"] for s in steps] == ["music_mood", "timer_set"]
