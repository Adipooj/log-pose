const state = {
  stageIndex: 0,
  unlocked: false,
  completed: [],
  lastMessage: 'Enter the first password to wake the Log Pose.',
  distance: null,
  bearing: 0,
  heading: 0,
  targetBearing: 0,
  targetDisplayAngle: 0,
  displayAngle: 0,
  motionReady: false,
  gpsReady: false,
  lastFix: null,
  finished: false,
  targetLabel: 'First Log',
  progressText: '0/4 islands reached',
  lastSentAt: 0,
  lastSplashAt: 0,
};

const el = {};
function cacheDom() {
  el.answer = document.getElementById('answer');
  el.unlockBtn = document.getElementById('unlockBtn');
  el.motionBtn = document.getElementById('motionBtn');
  el.resetBtn = document.getElementById('resetBtn');
  el.message = document.getElementById('message');
  el.statusPill = document.getElementById('statusPill');
  el.progressText = document.getElementById('progressText');
  el.stageName = document.getElementById('stageName');
  el.fixChip = document.getElementById('fixChip');
  el.distanceText = document.getElementById('distanceText');
  el.directionText = document.getElementById('directionText');
  el.lastFixText = document.getElementById('lastFixText');
  el.motionText = document.getElementById('motionText');
  el.distanceLabel = document.getElementById('distanceLabel');
  el.bearingValue = document.getElementById('bearingValue');
  el.compassState = document.getElementById('compassState');
  el.targetLabel = document.getElementById('targetLabel');
  el.targetDot = document.getElementById('targetDot');
  el.flash = document.getElementById('flash');
  el.successOverlay = document.getElementById('successOverlay');
  el.successSubtitle = document.getElementById('successSubtitle');
  el.stageDots = document.getElementById('stageDots');
  el.compassRing = document.getElementById('compassRing');
}

function degToRad(d) {
  return d * Math.PI / 180;
}

function normalizeAngle(deg) {
  return ((deg % 360) + 360) % 360;
}

function bearingLabel(deg) {
  const labels = ['N','NE','E','SE','S','SW','W','NW'];
  return labels[Math.round(normalizeAngle(deg) / 45) % 8];
}

function formatDistance(meters) {
  if (meters == null || !Number.isFinite(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = degToRad(lat2 - lat1);
  const dLon = degToRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(degToRad(lat1)) * Math.cos(degToRad(lat2)) *
    Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function initialBearingDegrees(lat1, lon1, lat2, lon2) {
  const φ1 = degToRad(lat1);
  const φ2 = degToRad(lat2);
  const λ1 = degToRad(lon1);
  const λ2 = degToRad(lon2);
  const y = Math.sin(λ2 - λ1) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(λ2 - λ1);
  return normalizeAngle((Math.atan2(y, x) * 180 / Math.PI));
}

function setStatus(text) {
  el.message.textContent = text;
}

function renderStageDots() {
  el.stageDots.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const dot = document.createElement('div');
    dot.className = 'dot';
    if (state.completed[i]) dot.classList.add('done');
    if (i === state.stageIndex && !state.finished) dot.classList.add('current');
    el.stageDots.appendChild(dot);
  }
}

function updateUIFromState(payload) {
  state.stageIndex = payload.stage_index ?? state.stageIndex;
  state.unlocked = !!payload.unlocked;
  state.completed = Array.isArray(payload.completed) ? payload.completed : state.completed;
  state.lastMessage = payload.last_message || state.lastMessage;
  state.finished = !!payload.finished;
  state.progressText = payload.progress_text || state.progressText;
  state.targetLabel = payload.stage_name || state.targetLabel;

  el.stageName.textContent = state.finished ? 'Treasure Found' : state.targetLabel;
  el.progressText.textContent = state.progressText;
  el.statusPill.textContent = state.finished ? 'Hunt complete' : (state.unlocked ? 'Compass awake' : 'Compass dormant');
  el.compassState.textContent = state.finished ? 'Complete' : (state.unlocked ? 'Awake' : 'Dormant');
  el.motionText.textContent = state.motionReady ? 'Ready' : 'Pending';
  el.targetLabel.textContent = state.finished ? 'TREASURE' : (state.unlocked ? 'TARGET' : 'LOCKED');
  setStatus(state.lastMessage);
  renderStageDots();
}

function showFlash() {
  el.flash.classList.remove('hidden');
  el.flash.classList.add('show');
  clearTimeout(el.flash._timer);
  el.flash._timer = setTimeout(() => {
    el.flash.classList.remove('show');
    setTimeout(() => el.flash.classList.add('hidden'), 450);
  }, 220);
}

function showSuccess(subtitle) {
  el.successSubtitle.textContent = subtitle;
  el.successOverlay.classList.remove('hidden');
  el.successOverlay.classList.add('show');
  clearTimeout(el.successOverlay._timer);
  el.successOverlay._timer = setTimeout(() => {
    el.successOverlay.classList.remove('show');
    setTimeout(() => el.successOverlay.classList.add('hidden'), 450);
  }, 1600);
}

async function fetchState() {
  const res = await fetch('/api/state');
  const payload = await res.json();
  updateUIFromState(payload);
}

async function verifyPassword() {
  const password = (el.answer.value || '').trim().toLowerCase();
  if (!password) return;

  el.unlockBtn.disabled = true;
  try {
    const res = await fetch('/api/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const payload = await res.json();
    if (!res.ok) {
      setStatus(payload.message || 'Wrong word. The sea rejects this course.');
      el.answer.classList.add('shake');
      setTimeout(() => el.answer.classList.remove('shake'), 450);
      return;
    }

    state.unlocked = true;
    state.lastMessage = payload.message;
    updateUIFromState(await (await fetch('/api/state')).json());
    setStatus(payload.message);
    if (navigator.vibrate) navigator.vibrate(28);
    el.answer.value = '';
  } finally {
    el.unlockBtn.disabled = false;
  }
}

async function pushLocation(lat, lon) {
  const now = Date.now();
  if (now - state.lastSentAt < 700) return;
  state.lastSentAt = now;

  try {
    const res = await fetch('/api/location', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat, lon }),
    });
    const payload = await res.json();
    if (!res.ok) return;

    const oldStage = state.stageIndex;
    updateUIFromState(payload);

    if (Number.isFinite(payload.distance_m)) {
      state.distance = payload.distance_m;
      state.bearing = payload.bearing_deg ?? state.bearing;
      state.targetBearing = payload.bearing_deg ?? state.targetBearing;
      state.targetDisplayAngle = normalizeAngle((payload.bearing_deg ?? 0) - (state.heading || 0));
      el.distanceText.textContent = formatDistance(payload.distance_m);
      el.directionText.textContent = `${bearingLabel(payload.bearing_deg ?? 0)} · ${Math.round(payload.bearing_deg ?? 0)}°`;
      el.distanceLabel.textContent = formatDistance(payload.distance_m);
      el.bearingValue.textContent = `${Math.round(payload.bearing_deg ?? 0)}° · ${bearingLabel(payload.bearing_deg ?? 0)}`;
      el.targetLabel.textContent = `${bearingLabel(payload.bearing_deg ?? 0)}°`;
      if (payload.distance_m <= 50 && payload.advanced) {
        showFlash();
        if (navigator.vibrate) navigator.vibrate([40, 30, 40]);
        showSuccess(payload.finished ? 'Treasure found.' : 'A new log awakens.');
      }
    }

    if (payload.stage_index !== oldStage) {
      state.targetDisplayAngle = 0;
      state.displayAngle = 0;
    }
  } catch (error) {
    console.error(error);
  }
}

function smoothAnimate() {
  const target = state.targetDisplayAngle || 0;
  let current = state.displayAngle || 0;
  const diff = ((target - current + 540) % 360) - 180;
  current = normalizeAngle(current + diff * 0.08);
  state.displayAngle = current;
  if (el.compassRing) {
    el.compassRing.style.setProperty('--ring-rotation', `${-normalizeAngle(state.heading || 0)}deg`);
  }
  const targetDotAngle = ((state.targetBearing || 0) - (state.heading || 0) - 90) * Math.PI / 180;
  const radius = 42;
  const cx = 50;
  const cy = 50;
  const x = cx + radius * Math.cos(targetDotAngle);
  const y = cy + radius * Math.sin(targetDotAngle);
  if (el.targetDot) {
    el.targetDot.style.left = `${x}%`;
    el.targetDot.style.top = `${y}%`;
  }

  requestAnimationFrame(smoothAnimate);
}

async function requestMotionPermission() {
  try {
    const D = window.DeviceOrientationEvent;
    if (D && typeof D.requestPermission === 'function') {
      const result = await D.requestPermission();
      state.motionReady = result === 'granted';
    } else {
      state.motionReady = true;
    }
  } catch (e) {
    state.motionReady = false;
  }
  el.motionText.textContent = state.motionReady ? 'Ready' : 'Pending';
}

function attachMotion() {
  const handler = (event) => {
    let heading = null;
    if (typeof event.webkitCompassHeading === 'number') {
      heading = event.webkitCompassHeading;
    } else if (typeof event.alpha === 'number') {
      const orientationAngle = screen.orientation?.angle ?? window.orientation ?? 0;
      heading = normalizeAngle(360 - event.alpha + orientationAngle);
    }
    if (Number.isFinite(heading)) {
      state.heading = heading;
      state.motionReady = true;
      el.motionText.textContent = 'Ready';
    }
  };

  if (window.DeviceOrientationEvent) {
    window.addEventListener('deviceorientationabsolute', handler, true);
    window.addEventListener('deviceorientation', handler, true);
  }
}

function attachGeolocation() {
  if (!navigator.geolocation) {
    setStatus('Geolocation unavailable on this device.');
    return;
  }

  navigator.geolocation.watchPosition(
    (pos) => {
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      state.gpsReady = true;
      state.lastFix = new Date();
      el.fixChip.textContent = 'Fix acquired';
      el.lastFixText.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      pushLocation(lat, lon);
    },
    () => {
      setStatus('Enable location access to continue the hunt.');
    },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 }
  );
}

function wireControls() {
  el.unlockBtn.addEventListener('click', verifyPassword);
  el.answer.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') verifyPassword();
  });
  el.motionBtn.addEventListener('click', requestMotionPermission);
  el.resetBtn.addEventListener('click', async () => {
    await fetch('/api/reset', { method: 'POST' });
    location.reload();
  });
}

(function init() {
  cacheDom();
  wireControls();
  attachMotion();
  attachGeolocation();
  fetchState();
  renderStageDots();
  smoothAnimate();
})();
