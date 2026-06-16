// static/script.js

(() => {
  // =========================
  // CONFIG
  // =========================
  const UNLOCK_RADIUS_METERS = 50;
  const GEO_UPDATE_MS = 400;          // throttle GPS updates
  const ORIENTATION_UPDATE_MS = 40;   // throttle sensor updates
  const SMOOTHING = 0.10;             // 0..1, higher = snappier
  const DEAD_BAND_DEG = 0.8;          // ignore tiny jitter
  const SNAP_NEAR_CARDINAL = 1.2;     // tiny magnet near exact values

  const STAGES = [
    { password: "aaryan", lat: 28.573680831410506, lon: 77.36733479575953, name: "First Log" },
    { password: "aditya", lat: 28.567157868385173, lon: 77.32114207516422, name: "Second Log" },
    { password: "vanya", lat: 28.566992798291995, lon: 77.32549283808748, name: "Third Log" },
    { password: "yash", lat: 28.54140182564927, lon: 77.3468556111019, name: "Fourth Log" },
  ];

  // =========================
  // DOM
  // =========================
  const el = {
    answer: document.getElementById("answer"),
    status: document.getElementById("status"),
    distance: document.getElementById("distance"),
    direction: document.getElementById("direction"),
    needle: document.getElementById("needle"),
    compass: document.querySelector(".compass"),
  };

  // =========================
  // STATE
  // =========================
  let stageIndex = 0;
  let unlocked = false;
  let target = null;

  let deviceHeading = 0;        // from sensor
  let targetBearing = 0;        // from GPS to target
  let displayedAngle = 0;       // smoothed final angle
  let lastGeoUpdate = 0;
  let lastOrientationUpdate = 0;
  let lastDistance = null;
  let reachLock = false;

  // =========================
  // HELPERS
  // =========================
  function normalizeAngle(deg) {
    return ((deg % 360) + 360) % 360;
  }

  function angleDelta(a, b) {
    // shortest signed difference from a -> b
    let d = normalizeAngle(b) - normalizeAngle(a);
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    return d;
  }

  function smoothAngle(current, target, factor = SMOOTHING) {
    const d = angleDelta(current, target);
    if (Math.abs(d) < DEAD_BAND_DEG) return current;

    let next = current + d * factor;
    next = normalizeAngle(next);

    // if we are extremely close, snap to avoid endless micro-jitter
    if (Math.abs(angleDelta(next, target)) < SNAP_NEAR_CARDINAL) {
      return normalizeAngle(target);
    }
    return next;
  }

  function toRadians(deg) {
    return (deg * Math.PI) / 180;
  }

  function toDegrees(rad) {
    return (rad * 180) / Math.PI;
  }

  function getDistance(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const dLat = toRadians(lat2 - lat1);
    const dLon = toRadians(lon2 - lon1);

    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRadians(lat1)) *
        Math.cos(toRadians(lat2)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);

    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function getBearing(lat1, lon1, lat2, lon2) {
    const y = Math.sin(toRadians(lon2 - lon1)) * Math.cos(toRadians(lat2));
    const x =
      Math.cos(toRadians(lat1)) * Math.sin(toRadians(lat2)) -
      Math.sin(toRadians(lat1)) *
        Math.cos(toRadians(lat2)) *
        Math.cos(toRadians(lon2 - lon1));

    return normalizeAngle(toDegrees(Math.atan2(y, x)));
  }

  function compassPoint(bearing) {
    const points = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    return points[Math.round(normalizeAngle(bearing) / 45) % 8];
  }

  function formatDistance(meters) {
    if (!Number.isFinite(meters)) return "--";
    if (meters < 1000) return `${Math.round(meters)} m`;
    return `${(meters / 1000).toFixed(2)} km`;
  }

  function vibrate(pattern) {
    if ("vibrate" in navigator) {
      navigator.vibrate(pattern);
    }
  }

  function setStatus(text) {
    if (el.status) el.status.textContent = text;
  }

  function updateCompassUI(finalAngle, currentBearing, currentDistance) {
    if (el.needle) {
      el.needle.style.transform = `rotate(${finalAngle}deg)`;
    }

    if (el.distance) {
      el.distance.textContent = `Distance: ${formatDistance(currentDistance)}`;
    }

    if (el.direction) {
      el.direction.textContent = `Direction: ${Math.round(currentBearing)}° ${compassPoint(currentBearing)}`;
    }

    if (el.compass) {
      // optional subtle rotation if your compass container supports it
      el.compass.style.setProperty("--compass-angle", `${finalAngle}deg`);
    }
  }

  function currentStage() {
    return STAGES[stageIndex] || null;
  }

  function unlockStage() {
    unlocked = true;
    reachLock = false;
    setStatus(`Compass awakened — ${currentStage()?.name || "next island"} unlocked.`);
    vibrate([25, 30, 25]);
  }

  function advanceStage() {
    stageIndex += 1;
    unlocked = false;
    target = null;
    reachLock = false;
    displayedAngle = 0;
    deviceHeading = 0;
    targetBearing = 0;

    if (el.answer) el.answer.value = "";

    if (stageIndex >= STAGES.length) {
      setStatus("🏴‍☠️ Treasure found. The hunt is complete.");
      vibrate([60, 40, 60, 40, 120]);
      return;
    }

    setStatus(`A new log awakens. Solve the next clue.`);
  }

  function submitAnswer() {
    const stage = currentStage();
    if (!stage) return;

    const value = (el.answer?.value || "").trim().toLowerCase();

    if (value === stage.password) {
      target = stage;
      unlockStage();
    } else {
      setStatus("Wrong password. The sea rejects this course.");
      vibrate(35);
    }
  }

  // =========================
  // MOTION / COMPASS HEADING
  // =========================
  function handleOrientation(event) {
    const now = performance.now();
    if (now - lastOrientationUpdate < ORIENTATION_UPDATE_MS) return;
    lastOrientationUpdate = now;

    let heading = null;

    // iOS Safari
    if (typeof event.webkitCompassHeading === "number") {
      heading = normalizeAngle(event.webkitCompassHeading);
    } else if (typeof event.alpha === "number") {
      // Generic fallback
      const screenAngle = (screen.orientation && typeof screen.orientation.angle === "number")
        ? screen.orientation.angle
        : (typeof window.orientation === "number" ? window.orientation : 0);

      heading = normalizeAngle(360 - event.alpha + screenAngle);
    }

    if (Number.isFinite(heading)) {
      deviceHeading = heading;
      if (!unlocked) {
        // Keep the idle compass calm instead of spinning wildly
        displayedAngle = smoothAngle(displayedAngle, heading, 0.06);
        updateCompassUI(displayedAngle, heading, lastDistance ?? 0);
      }
    }
  }

  async function requestMotionPermissionIfNeeded() {
    try {
      const DO = window.DeviceOrientationEvent;
      if (!DO) {
        setStatus("Motion sensors are unavailable on this device.");
        return;
      }

      if (typeof DO.requestPermission === "function") {
        const result = await DO.requestPermission();
        if (result === "granted") {
          window.addEventListener("deviceorientation", handleOrientation, true);
          window.addEventListener("deviceorientationabsolute", handleOrientation, true);
          setStatus("Motion access granted.");
        } else {
          setStatus("Motion access denied.");
        }
      } else {
        window.addEventListener("deviceorientation", handleOrientation, true);
        window.addEventListener("deviceorientationabsolute", handleOrientation, true);
      }
    } catch {
      setStatus("Motion permission could not be enabled.");
    }
  }

  // =========================
  // GEOLOCATION
  // =========================
  function startTracking() {
    if (!navigator.geolocation) {
      setStatus("Geolocation is unavailable on this browser.");
      return;
    }

    navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastGeoUpdate < GEO_UPDATE_MS) return;
        lastGeoUpdate = now;

        if (!unlocked || !target) return;

        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;

        const dist = getDistance(lat, lon, target.lat, target.lon);
        const bearing = getBearing(lat, lon, target.lat, target.lon);

        lastDistance = dist;
        targetBearing = bearing;

        // Key formula:
        // final compass rotation = target bearing - device heading
        const rawFinal = normalizeAngle(bearing - deviceHeading);

        // Smooth the actual displayed angle toward the raw final angle
        displayedAngle = smoothAngle(displayedAngle, rawFinal, SMOOTHING);

        updateCompassUI(displayedAngle, bearing, dist);

        if (dist <= UNLOCK_RADIUS_METERS && !reachLock) {
          reachLock = true;
          vibrate([40, 30, 40]);
          setStatus("Island reached. Next clue unlocked.");
          setTimeout(() => {
            advanceStage();
          }, 850);
        }
      },
      () => {
        setStatus("Enable location access to continue the hunt.");
      },
      {
        enableHighAccuracy: true,
        maximumAge: 1000,
        timeout: 10000,
      }
    );
  }

  // =========================
  // RAF LOOP FOR SMOOTHNESS
  // =========================
  function animationLoop() {
    if (unlocked && target) {
      const rawFinal = normalizeAngle(targetBearing - deviceHeading);
      displayedAngle = smoothAngle(displayedAngle, rawFinal, SMOOTHING);
      updateCompassUI(displayedAngle, targetBearing, lastDistance ?? 0);
    } else if (!unlocked && Number.isFinite(deviceHeading)) {
      displayedAngle = smoothAngle(displayedAngle, deviceHeading, 0.04);
      updateCompassUI(displayedAngle, deviceHeading, lastDistance ?? 0);
    }

    requestAnimationFrame(animationLoop);
  }

  // =========================
  // EVENTS
  // =========================
  document.addEventListener("DOMContentLoaded", async () => {
    if (el.answer) {
      el.answer.addEventListener("keydown", (e) => {
        if (e.key === "Enter") submitAnswer();
      });
    }

    if (document.getElementById("unlockBtn")) {
      document.getElementById("unlockBtn").addEventListener("click", submitAnswer);
    }

    if (document.getElementById("motionBtn")) {
      document.getElementById("motionBtn").addEventListener("click", requestMotionPermissionIfNeeded);
    }

    // Start calm idle animation
    requestAnimationFrame(animationLoop);

    // Start GPS tracking immediately; it only becomes active once unlocked
    startTracking();

    setStatus("Awaiting the first password...");
  });

  // Expose for inline button handlers if your HTML uses them
  window.submitAnswer = submitAnswer;
  window.requestMotionPermissionIfNeeded = requestMotionPermissionIfNeeded;
})();