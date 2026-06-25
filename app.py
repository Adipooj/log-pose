from __future__ import annotations

import math
import os
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Dict, List

from flask import Flask, jsonify, render_template, request, session

app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY", "log-pose-dev-secret-change-me")

UNLOCK_RADIUS_METERS = 50

@dataclass(frozen=True)
class Stage:
    password: str
    name: str
    lat: float
    lon: float

STAGES: List[Stage] = [
    # Stage 1 - TGIP
    Stage(
        "tgip",
        "First Log",
        28.5684,
        77.3258,
    ),

    # Stage 2 - Chili's
    Stage(
        "chilis",
        "Second Log",
        28.567076916927906,
        77.32153569862942,
    ),

    # Stage 3 - Ramagya
    Stage(
        "ramagya",
        "Third Log",
        28.573822843126553,
        77.3666849092518,
    ),

    # Stage 4 - Theos
    Stage(
        "theos",
        "Fourth Log",
        28.570619809817703,
        77.36203113808759,
    ),
]

def _state() -> Dict[str, Any]:
    session.setdefault("stage_index", 0)
    session.setdefault("stage_unlocked", False)
    session.setdefault("completed", [False] * len(STAGES))
    session.setdefault("last_message", "Enter the first password to wake the Log Pose.")
    session.setdefault("last_fix", None)
    return {
        "stage_index": int(session["stage_index"]),
        "stage_unlocked": bool(session["stage_unlocked"]),
        "completed": list(session["completed"]),
        "last_message": str(session["last_message"]),
        "last_fix": session["last_fix"],
    }

def _save_state(stage_index: int | None = None, stage_unlocked: bool | None = None,
                completed: List[bool] | None = None, last_message: str | None = None) -> None:
    if stage_index is not None:
        session["stage_index"] = int(stage_index)
    if stage_unlocked is not None:
        session["stage_unlocked"] = bool(stage_unlocked)
    if completed is not None:
        session["completed"] = list(completed)
    if last_message is not None:
        session["last_message"] = str(last_message)
    session.modified = True

def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(dlon / 2) ** 2
    )
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))

def _bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    lam1 = math.radians(lon1)
    lam2 = math.radians(lon2)
    y = math.sin(lam2 - lam1) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(lam2 - lam1)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0

def _current_stage() -> Stage | None:
    idx = int(session.get("stage_index", 0))
    if 0 <= idx < len(STAGES):
        return STAGES[idx]
    return None

def _progress_payload() -> Dict[str, Any]:
    s = _state()
    idx = s["stage_index"]
    stage = _current_stage()
    finished = idx >= len(STAGES)

    return {
        "stage_index": idx,
        "finished": finished,
        "unlocked": s["stage_unlocked"] if not finished else False,
        "completed": s["completed"],
        "last_message": s["last_message"],
        "stage_name": stage.name if stage else "Treasure Found",
        "progress_text": f"{sum(1 for x in s['completed'] if x)}/{len(STAGES)} islands reached",
        "radius_m": UNLOCK_RADIUS_METERS,
    }

@app.route("/")
def home():
    _state()
    return render_template("index.html", stages=len(STAGES), radius=UNLOCK_RADIUS_METERS)

@app.route("/api/state")
def api_state():
    return jsonify(_progress_payload())

@app.route("/api/verify", methods=["POST"])
def api_verify():
    data = request.get_json(silent=True) or {}
    password = str(data.get("password", "")).strip().lower()
    stage = _current_stage()

    if stage is None:
        return jsonify({"ok": False, "finished": True, "message": "Treasure found."})

    if password == stage.password:
        _save_state(stage_unlocked=True, last_message=f"The {stage.name} awakens. Follow the needle.")
        return jsonify({
            "ok": True,
            "message": f"The {stage.name} awakens. Follow the needle.",
            "stage_name": stage.name,
            "stage_index": int(session["stage_index"]),
        })

    _save_state(last_message="Wrong word. The sea rejects this course.")
    return jsonify({"ok": False, "message": "Wrong word. The sea rejects this course."}), 401

@app.route("/api/location", methods=["POST"])
def api_location():
    data = request.get_json(silent=True) or {}
    try:
        lat = float(data.get("lat"))
        lon = float(data.get("lon"))
    except (TypeError, ValueError):
        return jsonify({"ok": False, "message": "Invalid location payload."}), 400

    session["last_fix"] = datetime.utcnow().isoformat(timespec="seconds") + "Z"

    stage = _current_stage()
    s = _state()
    if stage is None:
        return jsonify({
            **_progress_payload(),
            "ok": True,
            "distance_m": None,
            "bearing_deg": None,
            "target_label": None,
            "target_reached": True,
            "lat": None,
            "lon": None,
        })

    if not s["stage_unlocked"]:
        return jsonify({
            **_progress_payload(),
            "ok": True,
            "distance_m": None,
            "bearing_deg": None,
            "target_label": stage.name,
            "target_reached": False,
            "lat": None,
            "lon": None,
        })

    distance = _haversine_m(lat, lon, stage.lat, stage.lon)
    bearing = _bearing_deg(lat, lon, stage.lat, stage.lon)
    reached = distance <= UNLOCK_RADIUS_METERS

    completed = list(s["completed"])
    advanced = False
    finished = False
    target_name = stage.name

    if reached:
        completed[session["stage_index"]] = True
        advanced = True
        session["stage_unlocked"] = False
        session["stage_index"] = int(session["stage_index"]) + 1
        session["completed"] = completed
        session["last_message"] = f"{stage.name} reached. A new log awakens."
        next_stage = _current_stage()
        if next_stage is None:
            finished = True
            session["last_message"] = "🏴‍☠️ Treasure found. The final island has been reached."
        else:
            target_name = next_stage.name

    session.modified = True

    payload = _progress_payload()
    payload.update({
        "ok": True,
        "distance_m": round(distance, 2),
        "bearing_deg": round(bearing, 2),
        "bearing_label": _bearing_label(bearing),
        "target_label": target_name,
        "target_reached": reached,
        "advanced": advanced,
        "finished": finished or payload["finished"],
        "lat": None,
        "lon": None,
    })
    return jsonify(payload)

def _bearing_label(bearing: float) -> str:
    points = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
    idx = int(round((bearing % 360) / 45.0)) % 8
    return points[idx]

@app.route("/api/reset", methods=["POST"])
def api_reset():
    session.clear()
    _state()
    return jsonify({"ok": True, "message": "Session reset."})

if __name__ == "__main__":
    app.run()
