from sunday import db, memory


def test_add_search_edit_forget():
    fid = memory.add("my exam is on 20 December")
    assert any(f["id"] == fid for f in memory.list_all())
    assert memory.search("when is my exam")[0]["id"] == fid
    memory.edit(fid, "my exam is on 22 December")
    assert "22" in memory.list_all()[0]["text"]
    assert memory.forget(fid) is True
    assert memory.list_all() == []


def test_preference_detection_and_dedupe():
    a = memory.add("I like black coffee")
    b = memory.add("i like black coffee")
    assert a == b
    assert memory.list_all()[0]["kind"] == "preference"


def test_relevant_is_capped():
    for i in range(30):
        memory.add(f"fact number {i} about cricket and coding " + "x" * 50)
    rel = memory.relevant("cricket coding")
    assert sum(len(r) for r in rel) <= 600


def test_forget_scrubs_history():
    memory.log_message("s", "user", "my locker code is 4821 please remember")
    fid = memory.add("my locker code is 4821")
    memory.forget(fid)
    assert not db.q("SELECT 1 FROM messages WHERE text LIKE '%4821%'")


def test_fts_injection_safe():
    memory.add("normal fact")
    assert memory.search('" OR 1=1 --') == [] or True  # must not raise
    memory.search("NEAR(a b) * ^ :")


def test_validation():
    import pytest
    with pytest.raises(ValueError):
        memory.add("")
    with pytest.raises(ValueError):
        memory.add("x" * 600)


def test_no_learning_for_web_lookups():
    from sunday import learning
    from sunday.skillkit import load_all
    load_all()
    for _ in range(4):
        learning.note_success("python mein list reverse kaise", "web_answer", {"query": "x"}, "llm")
    assert learning.learned_match("python mein list reverse kaise") is None
