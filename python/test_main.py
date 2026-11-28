from datetime import datetime, timedelta, timezone
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from main import app

client=TestClient(app)

@pytest.fixture
def auth(monkeypatch):
    monkeypatch.setenv("SERVICE_KEY","test-only")
    return {"X-Service-Key":"test-only"}

def test_eta_and_coordinates(auth):
    point={"lat":41.88,"lon":-87.64}
    assert client.post("/eta",json={"origin":point,"destination":point}).status_code==401
    assert client.post("/eta",headers=auth,json={"origin":point,"destination":point}).json()["minutes"]==0
    assert client.post("/eta",headers=auth,json={"origin":{"lat":91,"lon":0},"destination":point}).status_code==422

def test_capacity_and_windows(auth):
    now=datetime.now(timezone.utc)
    stop={"id":str(uuid4()),"lat":41.88,"lon":-87.64,"load":5,"window_start":now.isoformat(),"due_at":(now+timedelta(hours=2)).isoformat()}
    payload={"origin":{"lat":41.88,"lon":-87.64},"capacity":5,"stops":[stop]}
    assert client.post("/plan",headers=auth,json=payload).json()["stops"][0]["id"]==stop["id"]
    assert client.post("/plan",headers=auth,json={**payload,"capacity":4}).status_code==422
    assert client.post("/plan",headers=auth,json={**payload,"stops":[{**stop,"due_at":now.isoformat()}]}).status_code==422
