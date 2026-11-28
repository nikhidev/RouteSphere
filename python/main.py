import hmac
import math
import os
from datetime import datetime, timedelta, timezone
from typing import Annotated
from uuid import UUID
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import AwareDatetime, BaseModel, Field

app = FastAPI(title="RouteSphere Route and ETA Sandbox")
SPEED_KMH = 35
SERVICE_MINUTES = 8

def authorized(x_service_key: Annotated[str, Header()] = ""):
    key = os.environ.get("SERVICE_KEY", "")
    if not key or not hmac.compare_digest(key.encode(), x_service_key.encode()):
        raise HTTPException(401, "Service authentication required")

class Point(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)

class Stop(Point):
    id: UUID
    load: int = Field(gt=0, le=100000)
    window_start: AwareDatetime
    due_at: AwareDatetime

class Plan(BaseModel):
    origin: Point
    capacity: int = Field(gt=0, le=100000)
    stops: list[Stop] = Field(min_length=1, max_length=12)

class Eta(BaseModel):
    origin: Point
    destination: Point

def distance(a, b):
    x, y = math.radians(a.lat), math.radians(b.lat)
    dlon = math.radians(b.lon-a.lon)
    term = math.sin((y-x)/2)**2 + math.cos(x)*math.cos(y)*math.sin(dlon/2)**2
    return 6371 * 2 * math.asin(math.sqrt(min(1, max(0, term))))

@app.get("/health")
def health():
    return {"status":"ok"}

@app.post("/eta", dependencies=[Depends(authorized)])
def eta(data: Eta):
    km = distance(data.origin, data.destination)
    return {"minutes":math.ceil(km/SPEED_KMH*60),"distance_km":round(km,2),"mode":"simulated"}

@app.post("/plan", dependencies=[Depends(authorized)])
def plan(data: Plan):
    if sum(stop.load for stop in data.stops)>data.capacity or len({s.id for s in data.stops})!=len(data.stops):
        raise HTTPException(422,"Vehicle capacity or stop uniqueness constraint")
    remaining = list(data.stops)
    current, departure = data.origin, datetime.now(timezone.utc)
    result, total = [], 0
    while remaining:
        candidates = []
        for stop in remaining:
            km = distance(current, stop)
            arrive = max(departure+timedelta(minutes=km/SPEED_KMH*60), stop.window_start)
            if arrive+timedelta(minutes=SERVICE_MINUTES) <= stop.due_at:
                candidates.append((km, stop.due_at, str(stop.id), stop, arrive))
        if not candidates:
            raise HTTPException(422,"No feasible next stop")
        km, _, _, stop, arrive = min(candidates, key=lambda c:c[:3])
        result.append({"id":stop.id,"eta":arrive,"distance_km":round(km,2)})
        total += km
        current, departure = stop, arrive+timedelta(minutes=SERVICE_MINUTES)
        remaining.remove(stop)
    return {"stops":result,"distance_km":round(total,2),"mode":"simulated"}
