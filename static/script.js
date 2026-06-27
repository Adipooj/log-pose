(() => {
  "use strict";

  // =========================
  // CONFIG
  // =========================
  const UNLOCK_RADIUS_METERS = 50;
  const GEO_UPDATE_MS = 400;
  const ORIENTATION_UPDATE_MS = 40;
  const SMOOTHING_ACTIVE = 0.10;
  const SMOOTHING_IDLE = 0.04;
  const DEAD_BAND_DEG = 0.8;
  const SNAP_NEAR_CARDINAL = 1.2;

  const STAGES = [
  {
    password: "tgip",
    lat: 28.5684,
    lon: 77.3258,
    name: "First Log",
  },
  {
    password: "chilis",
    lat: 28.567076916927906,
    lon: 77.32153569862942,
    name: "Second Log",
  },
  {
    password: "ramagya",
    lat: 28.573822843126553,
    lon: 77.3666849092518,
    name: "Third Log",
  },
  {
    password: "theos",
    lat: 28.570619809817703,
    lon: 77.36203113808759,
    name: "Fourth Log",
  },
];
  
  // =========================
  // DOM
  // =========================
  const el = {
    answer: document.getElementById("answer"),
    unlockBtn: document.getElementById("unlockBtn"),
    motionBtn: document.getElementById("motionBtn"),
    resetBtn: document.getElementById("resetBtn"),

    progressText: document.getElementById("progressText"),
    statusPill: document.getElementById("statusPill"),
    stageName: document.getElementById("stageName"),
    fixChip: document.getElementById("fixChip"),

    compassRing: document.getElementById("compassRing"),
    distanceLabel: document.getElementById("distanceLabel"),
    bearingValue: document.getElementById("bearingValue"),
    compassState: document.getElementById("compassState"),
    message: document.getElementById("message"),

    distanceText: document.getElementById("distanceText"),
    directionText: document.getElementById("directionText"),
    lastFixText: document.getElementById("lastFixText"),
    motionText: document.getElementById("motionText"),
    stageDots: document.getElementById("stageDots"),

    flash: document.getElementById("flash"),
    successOverlay: document.getElementById("successOverlay"),
    successSubtitle: document.getElementById("successSubtitle"),

    targetDot: document.getElementById("targetDot"),
    targetLabel: document.getElementById("targetLabel"),
  };

  // =========================
  // STATE
  // =========================
  let stageIndex = 0;
  let unlocked = false;
  let target = null;
  let finished = false;

  let deviceHeading = 0;
  let targetBearing = 0;
  let displayedAngle = 0;

  let lastGeoUpdate = 0;
  let lastOrientationUpdate = 0;
  let lastDistance = null;
  let lastFixAt = null;
  let geoWatchId = null;
  let reachLock = false;

  let motionReady = false;
  let motionState = "Pending";

  // =========================
  // HELPERS
  // =========================
  function normalizeAngle(deg) {
    return ((deg % 360) + 360) % 360;
  }

  function angleDelta(a, b) {
    let d = normalizeAngle(b) - normalizeAngle(a);
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    return d;
  }

  function smoothAngle(current, targetAngle, factor) {
    const d = angleDelta(current, targetAngle);
    if (Math.abs(d) < DEAD_BAND_DEG) return current;

    let next = current + d * factor;
    next = normalizeAngle(next);

    if (Math.abs(angleDelta(next, targetAngle)) < SNAP_NEAR_CARDINAL) {
      return normalizeAngle(targetAngle);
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
    if (!Number.isFinite(meters)) return "—";
    if (meters < 1000) return `${Math.round(meters)} m`;
    return `${(meters / 1000).toFixed(2)} km`;
  }

  function formatTimeAgo(ts) {
    if (!ts) return "No fix yet";
    const diff = Date.now() - ts.getTime();
    if (diff < 5000) return "Just now";
    if (diff < 60000) return `${Math.round(diff / 1000)}s ago`;
    return `${Math.round(diff / 60000)}m ago`;
  }

  function vibrate(pattern) {
    if ("vibrate" in navigator) {
      navigator.vibrate(pattern);
    }
  }

  function setText(node, text) {
    if (node) node.textContent = text;
  }

  function pulseFlash() {
    if (!el.flash) return;
    el.flash.classList.remove("hidden");
    el.flash.style.opacity = "1";
    window.setTimeout(() => {
      el.flash.style.opacity = "0";
      window.setTimeout(() => {
        el.flash.classList.add("hidden");
      }, 240);
    }, 120);
  }

  function showSuccessOverlay(subtitle) {
    if (!el.successOverlay) return;
    if (el.successSubtitle) el.successSubtitle.textContent = subtitle;
    el.successOverlay.classList.remove("hidden");
    window.setTimeout(() => {
      el.successOverlay.classList.add("hidden");
    }, 1800);
  }

  function renderStageDots() {
    if (!el.stageDots) return;

    el.stageDots.innerHTML = STAGES.map((_, i) => {
      const cls =
        i < stageIndex
          ? "dot reached"
          : i === stageIndex && !finished
            ? "dot active"
            : "dot";
      return `<span class="${cls}" aria-hidden="true"></span>`;
    }).join("");
  }

  function currentStage() {
    return STAGES[stageIndex] || null;
  }

  function updateHUD() {
    const total = STAGES.length;
    const done = Math.min(stageIndex, total);

    setText(el.progressText, `${done}/${total} islands reached`);
    setText(el.stageName, finished ? "Treasure Found" : (currentStage()?.name || "Treasure Found"));
    setText(el.statusPill, finished ? "Treasure found" : unlocked ? "Compass awake" : "Compass dormant");
    setText(el.compassState, finished ? "Complete" : unlocked ? "Active" : "Dormant");
    setText(el.fixChip, lastDistance == null ? "No fix yet" : formatDistance(lastDistance));
    setText(el.distanceLabel, lastDistance == null ? "—" : formatDistance(lastDistance));
    setText(el.bearingValue, Number.isFinite(targetBearing) ? `${Math.round(targetBearing)}°` : "—");
    setText(el.distanceText, lastDistance == null ? "—" : formatDistance(lastDistance));
    setText(el.directionText, Number.isFinite(targetBearing) ? `${Math.round(targetBearing)}° ${compassPoint(targetBearing)}` : "—");
    setText(el.lastFixText, formatTimeAgo(lastFixAt));

    if (el.motionText) {
      el.motionText.textContent = motionState;
    }

    if (el.targetLabel) {
      el.targetLabel.textContent = target ? target.name.toUpperCase() : "TARGET";
    }

    if (el.targetDot) {
      const opacity = lastDistance == null ? 0.35 : Math.max(0.25, 1 - lastDistance / 700);
      el.targetDot.style.opacity = String(opacity);
    }

    if (el.message) {
      if (finished) {
        el.message.textContent = "🏴‍☠️ Treasure found. The hunt is complete.";
      } else if (!unlocked) {
        el.message.textContent = "Enter the password for the current island to wake the Log Pose.";
      }
    }

    renderStageDots();
  }

  function stopGeoWatch() {
    if (geoWatchId != null && navigator.geolocation && typeof navigator.geolocation.clearWatch === "function") {
      navigator.geolocation.clearWatch(geoWatchId);
      geoWatchId = null;
    }
  }

  function resetHunt() {
    stopGeoWatch();

    stageIndex = 0;
    unlocked = false;
    target = null;
    finished = false;

    deviceHeading = 0;
    targetBearing = 0;
    displayedAngle = 0;
    lastDistance = null;
    lastFixAt = null;
    reachLock = false;

    if (el.answer) el.answer.value = "";

    if (el.compassRing) {
      el.compassRing.style.transform = "rotate(0deg)";
    }

    if (el.flash) {
      el.flash.classList.add("hidden");
      el.flash.style.opacity = "0";
    }

    if (el.successOverlay) {
      el.successOverlay.classList.add("hidden");
    }

    motionState = motionReady ? "Enabled" : "Pending";

    setText(el.message, "Enter the first password to wake the Log Pose.");
    setText(el.statusPill, "Compass dormant");
    setText(el.compassState, "Dormant");

    updateHUD();
    pulseFlash();
    vibrate(20);
  }

  function unlockStage() {
    unlocked = true;
    reachLock = false;
    motionState = motionReady ? "Enabled" : motionState;

    setText(el.message, `Compass awakened — ${currentStage()?.name || "next island"} unlocked.`);
    setText(el.statusPill, "Compass awake");
    setText(el.compassState, "Active");

    updateHUD();
    pulseFlash();
    vibrate([25, 30, 25]);
  }

  function advanceStage() {
    const prevStage = currentStage();
    stageIndex += 1;

    unlocked = false;
    target = null;
    reachLock = false;
    lastDistance = null;
    targetBearing = 0;
    displayedAngle = 0;
    deviceHeading = 0;
    lastFixAt = null;

    if (el.answer) el.answer.value = "";

    if (stageIndex >= STAGES.length) {
      finished = true;
      setText(el.message, "🏴‍☠️ Treasure found. The hunt is complete.");
      setText(el.statusPill, "Treasure found");
      setText(el.compassState, "Complete");
      pulseFlash();
      showSuccessOverlay(prevStage ? `The final island was reached after ${prevStage.name}.` : "The final island was reached.");
      vibrate([60, 40, 60, 40, 120]);
      updateHUD();
      return;
    }

    setText(el.message, "A new log awakens. Solve the next clue.");
    setText(el.statusPill, "Compass dormant");
    setText(el.compassState, "Dormant");
    updateHUD();
    pulseFlash();
    vibrate([30, 20, 30]);
  }

  function submitAnswer() {
    if (finished) return;

    const stage = currentStage();
    if (!stage) return;

    const value = (el.answer?.value || "").trim().toLowerCase();

    if (value === stage.password) {
      target = stage;
      unlockStage();
    } else {
      setText(el.message, "Wrong password. The sea rejects this course.");
      pulseFlash();
      vibrate(35);
    }
  }

  // =========================
  // MOTION
  // =========================
  function handleOrientation(event) {
    const now = performance.now();
    if (now - lastOrientationUpdate < ORIENTATION_UPDATE_MS) return;
    lastOrientationUpdate = now;

    let heading = null;

    if (typeof event.webkitCompassHeading === "number") {
      heading = normalizeAngle(event.webkitCompassHeading);
    } else if (typeof event.alpha === "number") {
      const screenAngle =
        (screen.orientation && typeof screen.orientation.angle === "number")
          ? screen.orientation.angle
          : (typeof window.orientation === "number" ? window.orientation : 0);

      heading = normalizeAngle(360 - event.alpha + screenAngle);
    }

    if (Number.isFinite(heading)) {
      deviceHeading = heading;
      motionReady = true;
      motionState = "Enabled";
      updateHUD();
    }
  }

  async function requestMotionPermissionIfNeeded() {
    try {
      const DO = window.DeviceOrientationEvent;
      if (!DO) {
        motionState = "Unsupported";
        motionReady = false;
        updateHUD();
        setText(el.message, "Motion sensors are unavailable on this device.");
        return;
      }

      if (typeof DO.requestPermission === "function") {
        const result = await DO.requestPermission();
        if (result === "granted") {
          motionReady = true;
          motionState = "Enabled";
          window.addEventListener("deviceorientation", handleOrientation, true);
          window.addEventListener("deviceorientationabsolute", handleOrientation, true);
          setText(el.message, "Motion access granted.");
        } else {
          motionState = "Denied";
          motionReady = false;
          setText(el.message, "Motion access denied.");
        }
      } else {
        motionReady = true;
        motionState = "Enabled";
        window.addEventListener("deviceorientation", handleOrientation, true);
        window.addEventListener("deviceorientationabsolute", handleOrientation, true);
        setText(el.message, "Motion enabled.");
      }

      updateHUD();
      pulseFlash();
    } catch {
      motionState = "Denied";
      motionReady = false;
      setText(el.message, "Motion permission could not be enabled.");
      updateHUD();
    }
  }

  // =========================
  // GEOLOCATION
  // =========================
  function startTracking() {
    if (!navigator.geolocation) {
      setText(el.message, "Geolocation is unavailable on this browser.");
      return;
    }

    stopGeoWatch();

    geoWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastGeoUpdate < GEO_UPDATE_MS) return;
        lastGeoUpdate = now;

        if (!unlocked || !target || finished) return;

        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;

        const dist = getDistance(lat, lon, target.lat, target.lon);
        const bearing = getBearing(lat, lon, target.lat, target.lon);

        lastDistance = dist;
        lastFixAt = new Date();
        targetBearing = bearing;

        const rawFinal = normalizeAngle(bearing - deviceHeading);
        displayedAngle = smoothAngle(displayedAngle, rawFinal, SMOOTHING_ACTIVE);

        if (el.compassRing) {
          el.compassRing.style.transform = `rotate(${displayedAngle}deg)`;
        }

        updateHUD();

        if (dist <= UNLOCK_RADIUS_METERS && !reachLock) {
          reachLock = true;
          setText(el.message, "Island reached. Next clue unlocked.");
          setText(el.statusPill, "Island reached");
          pulseFlash();
          vibrate([40, 30, 40]);

          window.setTimeout(() => {
            advanceStage();
          }, 850);
        }
      },
      () => {
        setText(el.message, "Enable location access to continue the hunt.");
        setText(el.compassState, "Dormant");
        updateHUD();
      },
      {
        enableHighAccuracy: true,
        maximumAge: 1000,
        timeout: 10000,
      }
    );
  }

  // =========================
  // RAF SMOOTHING LOOP
  // =========================
  function animationLoop() {
    if (finished) {
      requestAnimationFrame(animationLoop);
      return;
    }

    if (unlocked && target) {
      const rawFinal = normalizeAngle(targetBearing - deviceHeading);
      displayedAngle = smoothAngle(displayedAngle, rawFinal, SMOOTHING_ACTIVE);
    } else if (!unlocked) {
      displayedAngle = smoothAngle(displayedAngle, deviceHeading, SMOOTHING_IDLE);
    }

    if (el.compassRing) {
      el.compassRing.style.transform = `rotate(${displayedAngle}deg)`;
    }

    requestAnimationFrame(animationLoop);
  }

  // =========================
  // INIT
  // =========================
  document.addEventListener("DOMContentLoaded", () => {
    if (el.unlockBtn) el.unlockBtn.addEventListener("click", submitAnswer);
    if (el.motionBtn) el.motionBtn.addEventListener("click", requestMotionPermissionIfNeeded);
    if (el.resetBtn) el.resetBtn.addEventListener("click", resetHunt);

    if (el.answer) {
      el.answer.addEventListener("keydown", (e) => {
        if (e.key === "Enter") submitAnswer();
      });
    }

    renderStageDots();
    updateHUD();
    setText(el.message, "Enter the first password to wake the Log Pose.");
    startTracking();
    requestAnimationFrame(animationLoop);
  });

  // Expose for debugging / inline use
  window.submitAnswer = submitAnswer;
  window.requestMotionPermissionIfNeeded = requestMotionPermissionIfNeeded;
  window.resetHunt = resetHunt;
})();
