from fastapi.testclient import TestClient

from sunday import config, server

C = TestClient(server.app, base_url="http://127.0.0.1")
AUTH = {"authorization": f"Bearer {server.TOKEN}"}


def test_token_and_host():
    assert C.get("/v1/skills").status_code == 401
    assert C.get("/v1/skills", headers=AUTH).status_code == 200
    assert C.get("/health", headers={"host": "evil.com"}).status_code == 421


def test_remote_allow_list():
    h = {**AUTH, "host": "mac.tail1234.ts.net", "tailscale-user-login": "x@y.com"}
    config.save_settings({"remote_allow": []})
    assert C.get("/health", headers=h).status_code == 403            # not on allow-list
    config.save_settings({"remote_allow": ["x@y.com"]})
    assert C.get("/v1/skills", headers=h).status_code == 403         # endpoint not exposed remotely
    assert C.get("/health", headers=h).status_code == 200
    assert C.get("/health", headers={"host": "mac.tail1234.ts.net"}).status_code == 421  # tailnet host needs the TS header
    config.save_settings({"remote_allow": []})


def test_audio_websocket_needs_token_and_local_origin():
    from starlette.websockets import WebSocketDisconnect
    import pytest
    with pytest.raises(WebSocketDisconnect):
        with C.websocket_connect("ws://127.0.0.1/v1/audio") as ws:
            ws.send_bytes(b"\0\0" * 480)
            ws.receive_text()
    with pytest.raises(WebSocketDisconnect):
        with C.websocket_connect("ws://127.0.0.1/v1/audio", headers={**AUTH, "origin": "https://evil.com"}) as ws:
            ws.send_bytes(b"\0\0" * 480)
            ws.receive_text()
    from sunday import audio_hub
    before = audio_hub.STATS.get("frames", 0)
    with C.websocket_connect("ws://127.0.0.1/v1/audio", headers=AUTH) as ws:
        ws.send_bytes(b"\1\0" * 480)
    assert audio_hub.STATS["source"] in ("app", "test")


def test_no_cors_wildcard_and_bad_token():
    r = C.options("/v1/chat", headers={"origin": "https://evil.com", "access-control-request-method": "POST"})
    assert r.headers.get("access-control-allow-origin") in (None, "") and "*" not in r.headers.get("access-control-allow-origin", "")
    assert C.post("/v1/chat", json={"text": "hi"}, headers={"authorization": "Bearer wrong"}).status_code == 401
    assert C.post("/v1/stop", headers={"authorization": "Bearer " + server.TOKEN[:-1] + "x"}).status_code == 401
