// ============================================================
// SCRUNCY - Indoor Cycling
// Complete app.js
// ============================================================


// ------------------------------------------------------------
// 1. GLOBAL VARIABLES
// These must be declared before any functions use them.
// ------------------------------------------------------------

let trainerDevice = null;
let trainerServer = null;
let trainerControlPoint = null;
let trainerControlled = false;

let pendingControlResolve = null;
let pendingControlReject = null;
let pendingControlTimeout = null;

let workoutState = "ready";
let manualERGActive = false;

let activeStructuredWorkout = null;
let displayedStructuredWorkout = null;

let structuredIntervalIndex = 0;
let structuredIntervalStartedAt = null;
let structuredIntervalRemainingMs = 0;
let structuredWorkoutRunning = false;
let advancingInterval = false;

let sessionElapsedBeforePause = 0;
let sessionStartedAt = null;

let ticker = null;

// FIT activity recording for structured workouts only.
let fitRecording = null;
let fitEncoderModulePromise = null;
let latestPowerWatts = null;
let latestCadenceRpm = null;

// Automatically pause structured workouts after 10 seconds without pedalling.
const CADENCE_AUTO_PAUSE_MS = 10000;
let cadenceZeroSince = null;
let cadenceAutoPauseTimer = null;
let autoPausedByCadence = false;
let autoPauseTransitionInProgress = false;
let autoResumeRequested = false;

// Separate BLE heart-rate monitor connection (standard BLE Heart Rate Service).
let heartRateDevice = null;
let heartRateServer = null;
let heartRateCharacteristic = null;
let latestHeartRateBpm = null;
let heartRateConnectButton = null;
let heartRateConnectionStatus = null;
let fitExportPanel = null;
let fitExportButton = null;
let fitExportStatus = null;
let lastFitExportUrl = null;

let savedWorkouts = [];

// Free ride (trainer simulation mode). freeRideActive is true while the last
// mode sent to the trainer was simulation instead of ERG.
let freeRideActive = false;
let trainerModeToken = 0;

const STORAGE_KEY = "paceSavedWorkouts";


// ------------------------------------------------------------
// 2. BLUETOOTH UUIDS
// ------------------------------------------------------------

const FTMS_SERVICE = "00001826-0000-1000-8000-00805f9b34fb";

const INDOOR_BIKE_DATA =
    "00002ad2-0000-1000-8000-00805f9b34fb";

const FITNESS_MACHINE_CONTROL_POINT =
    "00002ad9-0000-1000-8000-00805f9b34fb";

const HEART_RATE_SERVICE = "0000180d-0000-1000-8000-00805f9b34fb";
const HEART_RATE_MEASUREMENT = "00002a37-0000-1000-8000-00805f9b34fb";


// ------------------------------------------------------------
// 3. HTML ELEMENTS
// ------------------------------------------------------------

const connectButton = document.getElementById("connectButton");
const connectionStatus = document.getElementById("connectionStatus");

const currentPowerDisplay = document.getElementById("currentPower");
const cadenceDisplay = document.getElementById("cadence");
let heartRateDisplay = document.getElementById("heartRate");

const targetWattsInput = document.getElementById("targetWatts");
const decreaseButton = document.getElementById("decreaseButton");
const increaseButton = document.getElementById("increaseButton");
const setTargetButton = document.getElementById("setTargetButton");

const manualStartButton = document.getElementById("manualStartButton");
const manualStopButton = document.getElementById("manualStopButton");

const activityStatus = document.getElementById("activityStatus");
const sessionTimeDisplay = document.getElementById("sessionTime");

const workoutProgressDisplay = document.getElementById("workoutProgress");
const workoutProgressBar = document.getElementById("workoutProgressBar");
const workoutIntervalDisplay =
    document.getElementById("workoutIntervalDisplay");

const pauseButton = document.getElementById("pauseButton");
const resumeButton = document.getElementById("resumeButton");
const stopButton = document.getElementById("stopButton");

const workoutNameInput = document.getElementById("workoutName");
const intervalCountDisplay = document.getElementById("intervalCount");
const intervalList = document.getElementById("intervalList");

const addIntervalButton = document.getElementById("addIntervalButton");
const workoutDurationDisplay = document.getElementById("workoutDuration");
const workoutTotalIntervalsDisplay =
    document.getElementById("workoutTotalIntervals");

const saveWorkoutButton = document.getElementById("saveWorkoutButton");
const savedWorkoutList = document.getElementById("savedWorkoutList");


// ------------------------------------------------------------
// 4. GENERAL HELPERS
// ------------------------------------------------------------

function formatTime(totalSeconds) {
    const seconds = Math.max(0, Math.floor(totalSeconds));

    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainingSeconds = seconds % 60;

    return [
        String(hours).padStart(2, "0"),
        String(minutes).padStart(2, "0"),
        String(remainingSeconds).padStart(2, "0")
    ].join(":");
}


function formatShortTime(totalSeconds) {
    const seconds = Math.max(0, Math.floor(totalSeconds));

    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;

    return (
        String(minutes).padStart(2, "0") +
        ":" +
        String(remainingSeconds).padStart(2, "0")
    );
}


function getTargetWatts() {
    const watts = Number(targetWattsInput.value);

    if (!Number.isFinite(watts)) {
        throw new Error("Please enter a valid target power.");
    }

    if (watts < 0 || watts > 2000) {
        throw new Error("Target power must be between 0 and 2000 watts.");
    }

    return Math.round(watts);
}


function showError(message) {
    console.error(message);
    alert(message);
}


// ------------------------------------------------------------
// HEART RATE MONITOR CONNECTION (STANDARD BLE HEART RATE SERVICE)
// ------------------------------------------------------------

function ensureHeartRateControls() {
    if (heartRateConnectButton && heartRateConnectionStatus) return;

    // The button and its status sit next to "Connect trainer" in index.html.
    const placedButton = document.getElementById("connectHeartRateButton");
    const placedStatus = document.getElementById("heartRateConnectionStatus");
    if (placedButton && placedStatus) {
        heartRateConnectButton = placedButton;
        heartRateConnectionStatus = placedStatus;
        heartRateConnectButton.addEventListener("click", connectHeartRateMonitor);
        return;
    }

    const host = connectionStatus?.parentElement || connectButton?.parentElement || document.body;
    const panel = document.createElement("div");
    panel.id = "heartRateConnectionControls";
    panel.style.cssText = "display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px;";

    heartRateConnectButton = document.createElement("button");
    heartRateConnectButton.type = "button";
    heartRateConnectButton.id = "connectHeartRateButton";
    heartRateConnectButton.textContent = "Connect heart rate monitor";
    heartRateConnectButton.style.cssText = "padding:9px 13px;border-radius:8px;border:1px solid currentColor;cursor:pointer;";
    heartRateConnectButton.addEventListener("click", connectHeartRateMonitor);

    heartRateConnectionStatus = document.createElement("span");
    heartRateConnectionStatus.id = "heartRateConnectionStatus";
    heartRateConnectionStatus.textContent = "HR monitor not connected";
    heartRateConnectionStatus.setAttribute("aria-live", "polite");

    panel.appendChild(heartRateConnectButton);
    panel.appendChild(heartRateConnectionStatus);
    host.appendChild(panel);

    // Keep the app functional even if the original HTML did not include this display.
    if (!heartRateDisplay) {
        const readout = document.createElement("span");
        readout.style.cssText = "display:inline-flex;gap:6px;align-items:center;margin-top:8px;";
        const label = document.createElement("strong");
        label.textContent = "Heart rate:";
        heartRateDisplay = document.createElement("span");
        heartRateDisplay.id = "heartRate";
        heartRateDisplay.textContent = "---";
        readout.append(label, heartRateDisplay);
        host.appendChild(readout);
    }
}

function setHeartRateConnectionStatus(message) {
    if (heartRateConnectionStatus) {
        heartRateConnectionStatus.textContent = message;
    }
    if (heartRateConnectButton) {
        heartRateConnectButton.textContent =
            heartRateDevice?.gatt?.connected
                ? "Disconnect heart rate monitor"
                : "Connect heart rate monitor";
    }
}

async function connectHeartRateMonitor() {
    try {
        if (!navigator.bluetooth) {
            throw new Error("Web Bluetooth is unavailable. Open SCRUNCY in Chrome or Edge on a supported device.");
        }

        ensureHeartRateControls();
        heartRateConnectButton.disabled = true;
        setHeartRateConnectionStatus("Connecting...");

        // Clicking the button while connected disconnects only the HR strap, not the trainer.
        if (heartRateDevice?.gatt?.connected) {
            heartRateDevice.gatt.disconnect();
            return;
        }

        // Reuse a previously selected device when possible; otherwise show the browser picker.
        if (!heartRateDevice) {
            heartRateDevice = await navigator.bluetooth.requestDevice({
                // Only show BLE devices that advertise the standard Heart Rate Service.
                // This avoids listing unrelated nearby Bluetooth devices.
                filters: [{ services: [HEART_RATE_SERVICE] }],
                optionalServices: [HEART_RATE_SERVICE]
            });
            heartRateDevice.addEventListener(
                "gattserverdisconnected",
                handleHeartRateDisconnect
            );
        }

        heartRateServer = await heartRateDevice.gatt.connect();
        const service = await heartRateServer.getPrimaryService(HEART_RATE_SERVICE);
        heartRateCharacteristic = await service.getCharacteristic(HEART_RATE_MEASUREMENT);

        heartRateCharacteristic.addEventListener(
            "characteristicvaluechanged",
            handleHeartRateMeasurement
        );
        await heartRateCharacteristic.startNotifications();

        setHeartRateConnectionStatus(
            "CONNECTED · " + (heartRateDevice.name || "Heart rate monitor")
        );
        console.log("Heart rate monitor connected:", heartRateDevice.name || "Unnamed device");

    } catch (error) {
        console.error("Heart rate monitor connection error:", error);
        setHeartRateConnectionStatus("NOT CONNECTED");
        alert("Could not connect to heart rate monitor: " + error.message);
    } finally {
        if (heartRateConnectButton) heartRateConnectButton.disabled = false;
        if (heartRateDevice?.gatt?.connected) {
            setHeartRateConnectionStatus(
                "CONNECTED · " + (heartRateDevice.name || "Heart rate monitor")
            );
        }
    }
}

function handleHeartRateMeasurement(event) {
    const data = event.target.value;
    if (!data || data.byteLength < 2) return;

    const flags = data.getUint8(0);
    const uses16BitValue = (flags & 0x01) !== 0;
    if (uses16BitValue && data.byteLength < 3) return;

    const bpm = uses16BitValue
        ? data.getUint16(1, true)
        : data.getUint8(1);

    if (!Number.isFinite(bpm) || bpm <= 0 || bpm > 65535) return;

    latestHeartRateBpm = bpm;
    if (heartRateDisplay) heartRateDisplay.textContent = String(bpm);

    if (activeStructuredWorkout && structuredWorkoutRunning) {
        const stats = activeStructuredWorkout.intervalStats[structuredIntervalIndex];
        if (stats) {
            stats.heartRateSum = (stats.heartRateSum || 0) + bpm;
            stats.heartRateSamples = (stats.heartRateSamples || 0) + 1;
        }
    }

    // Heart-rate notifications also refresh the FIT record timeline and workout display.
    recordFitSample();
    renderStructuredWorkout();
}

function handleHeartRateDisconnect() {
    console.log("Heart rate monitor disconnected.");
    heartRateServer = null;
    heartRateCharacteristic = null;
    latestHeartRateBpm = null;
    if (heartRateDisplay) heartRateDisplay.textContent = "---";
    setHeartRateConnectionStatus("HR monitor disconnected");
}


// ------------------------------------------------------------
// AUTOMATIC PAUSE WHEN CADENCE STAYS AT ZERO
// ------------------------------------------------------------

function clearCadenceAutoPauseDetection() {
    if (cadenceAutoPauseTimer !== null) {
        clearTimeout(cadenceAutoPauseTimer);
        cadenceAutoPauseTimer = null;
    }
    cadenceZeroSince = null;
}

function removeZeroCadencePowerFromWorkout(zeroCadenceStartedAt) {
    if (!activeStructuredWorkout || !Number.isFinite(zeroCadenceStartedAt)) {
        return;
    }

    // Remove every power and cadence reading from the start of the
    // zero-cadence period, so the on-screen averages match the FIT file.
    activeStructuredWorkout.intervalStats.forEach(stats => {
        if (Array.isArray(stats.cadenceReadings)) {
            stats.cadenceReadings = stats.cadenceReadings.filter(
                reading => reading.timestamp < zeroCadenceStartedAt
            );
            stats.cadenceSum = stats.cadenceReadings.reduce(
                (sum, reading) => sum + reading.cadence, 0
            );
            stats.cadenceSamples = stats.cadenceReadings.length;
        }

        if (!Array.isArray(stats.powerReadings)) return;

        stats.powerReadings = stats.powerReadings.filter(
            reading => reading.timestamp < zeroCadenceStartedAt
        );
        stats.powerSum = stats.powerReadings.reduce(
            (sum, reading) => sum + reading.power, 0
        );
        stats.powerSamples = stats.powerReadings.length;
    });
}

function handleCadenceForAutomaticPause(cadence) {
    if (!activeStructuredWorkout) return;

    if (cadence > 0) {
        clearCadenceAutoPauseDetection();

        if (autoPausedByCadence) {
            if (autoPauseTransitionInProgress) {
                // Wait for stop/free-ride commands to finish before sending resume commands.
                autoResumeRequested = true;
            } else if (!structuredWorkoutRunning) {
                resumeStructuredWorkout().catch(error => {
                    console.error("Automatic workout resume failed:", error);
                });
            }
        }
        return;
    }

    if (cadence !== 0 || !structuredWorkoutRunning ||
        cadenceAutoPauseTimer !== null || autoPausedByCadence) {
        return;
    }

    cadenceZeroSince = Date.now();
    const detectedZeroSince = cadenceZeroSince;

    cadenceAutoPauseTimer = setTimeout(() => {
        cadenceAutoPauseTimer = null;

        if (
            !activeStructuredWorkout ||
            !structuredWorkoutRunning ||
            latestCadenceRpm !== 0 ||
            cadenceZeroSince !== detectedZeroSince
        ) {
            return;
        }

        pauseStructuredWorkout({
            automatic: true,
            effectivePauseTime: detectedZeroSince
        }).catch(error => {
            console.error("Automatic workout pause failed:", error);
        });
    }, CADENCE_AUTO_PAUSE_MS);
}


// ------------------------------------------------------------
// 5. CONNECTION STATUS AND BUTTON STATES
// ------------------------------------------------------------

function setConnectionStatus(message) {
    connectionStatus.textContent = message;
    updateButtonStates();
}


function setWorkoutState(state) {
    workoutState = state;

    if (activityStatus) {
        activityStatus.textContent = state.toUpperCase();
    }

    updateButtonStates();
}


function updateButtonStates() {
    const connected = Boolean(
        trainerServer &&
        trainerServer.connected &&
        trainerControlled
    );

    if (connectButton) {
        connectButton.textContent = connected
            ? "Trainer connected"
            : "Connect trainer";
    }

    if (setTargetButton) {
        setTargetButton.disabled = !connected;
    }

    if (manualStartButton) {
        manualStartButton.disabled =
            !connected ||
            manualERGActive ||
            Boolean(activeStructuredWorkout);
    }

    if (manualStopButton) {
        manualStopButton.disabled =
            !connected || (!manualERGActive && !isManualSession());
    }

    if (pauseButton) {
        pauseButton.disabled =
            !activeStructuredWorkout || !structuredWorkoutRunning;
    }

    if (resumeButton) {
        resumeButton.disabled =
            !activeStructuredWorkout || structuredWorkoutRunning;
    }

    if (stopButton) {
        stopButton.disabled = !activeStructuredWorkout;
    }
}


// ------------------------------------------------------------
// 6. BLUETOOTH CONTROL POINT
// ------------------------------------------------------------

function handleControlPointResponse(event) {
    const data = event.target.value;

    if (data.byteLength < 3) {
        return;
    }

    const responseCode = data.getUint8(0);
    const requestedOpcode = data.getUint8(1);
    const resultCode = data.getUint8(2);

    if (responseCode !== 0x80) {
        return;
    }

    if (!pendingControlResolve) {
        return;
    }

    if (pendingControlTimeout) {
        clearTimeout(pendingControlTimeout);
        pendingControlTimeout = null;
    }

    const resolve = pendingControlResolve;
    const reject = pendingControlReject;

    pendingControlResolve = null;
    pendingControlReject = null;

    if (resultCode === 0x01) {
        resolve(true);
    } else {
        reject(
            new Error(
                "Trainer rejected command. Response code: " +
                resultCode +
                " (command " +
                requestedOpcode +
                ")"
            )
        );
    }
}


// Commands are queued so two callers (for example the free ride resistance
// update and a workout resuming) can never collide.
let controlCommandQueue = Promise.resolve();

function sendControlCommand(command) {
    const run = () => sendControlCommandNow(command);
    const result = controlCommandQueue.then(run, run);
    controlCommandQueue = result.catch(() => {});
    return result;
}


async function sendControlCommandNow(command) {
    if (!trainerControlPoint) {
        throw new Error("Trainer control point is not available.");
    }

    if (pendingControlResolve) {
        throw new Error("Another trainer command is still being processed.");
    }

    return new Promise(async (resolve, reject) => {
        pendingControlResolve = resolve;
        pendingControlReject = reject;

        pendingControlTimeout = setTimeout(() => {
            pendingControlResolve = null;
            pendingControlReject = null;
            pendingControlTimeout = null;

            reject(new Error("Trainer did not respond to the command."));
        }, 5000);

        try {
            await trainerControlPoint.writeValue(
                new Uint8Array(command)
            );
        } catch (error) {
            clearTimeout(pendingControlTimeout);
            pendingControlTimeout = null;

            pendingControlResolve = null;
            pendingControlReject = null;

            reject(error);
        }
    });
}


async function requestTrainerControl() {
    if (trainerControlled) {
        return;
    }

    await sendControlCommand([0x00]);

    trainerControlled = true;
    updateButtonStates();

    console.log("Trainer control acquired.");
}


async function setTrainerPower(watts) {
    // Target power (ERG) replaces simulation mode.
    trainerModeToken++;
    freeRideActive = false;

    await requestTrainerControl();

    const buffer = new ArrayBuffer(2);
    const view = new DataView(buffer);

    view.setInt16(0, watts, true);

    const bytes = new Uint8Array(3);
    bytes[0] = 0x05;
    bytes[1] = buffer ? view.getUint8(0) : 0;
    bytes[2] = view.getUint8(1);

    await sendControlCommand(bytes);

    console.log("Target power set to", watts, "W.");
}


async function startTrainer() {
    await requestTrainerControl();
    await sendControlCommand([0x07]);
}


async function pauseTrainer() {
    await sendControlCommand([0x08, 0x02]);
}


async function stopTrainer() {
    await sendControlCommand([0x08, 0x01]);
}

async function switchToFreeRide(options = {}) {
    const { start = true } = options;

    // Several commands may be in flight (for example a workout starting right
    // after connecting). The newest mode request wins.
    const token = ++trainerModeToken;

    // A trainer that was stopped can ignore simulation settings until it is
    // started again, so start it first unless it is known to be running.
    if (start) {
        try {
            await startTrainer();
        } catch (error) {
            console.warn("Could not start trainer before free ride:", error);
        }
    }

    if (token !== trainerModeToken) return;

    freeRideSmoothedCadence = Number.isFinite(latestCadenceRpm) ? latestCadenceRpm : 0;
    await sendFreeRideParameters(computeFreeRideGradePercent());

    if (token === trainerModeToken) {
        freeRideActive = true;
        updateFreeRideUi();
        console.log("Trainer switched to free ride.");
    }
}


// ------------------------------------------------------------
// 7. BLUETOOTH CONNECTION
// ------------------------------------------------------------

async function connectTrainer() {
    try {
        if (!navigator.bluetooth) {
            throw new Error(
                "Web Bluetooth is not available. Please use Chrome or Edge on a supported device."
            );
        }

        connectButton.disabled = true;
        connectionStatus.textContent = "CONNECTING...";

        trainerDevice = await navigator.bluetooth.requestDevice({
            filters: [
                { services: [FTMS_SERVICE] }
            ],
            optionalServices: [
                "00001818-0000-1000-8000-00805f9b34fb",
                "0000180d-0000-1000-8000-00805f9b34fb"
            ]
        });

        trainerDevice.addEventListener(
            "gattserverdisconnected",
            handleDisconnect
        );

        trainerServer = await trainerDevice.gatt.connect();

        const ftmsService =
            await trainerServer.getPrimaryService(FTMS_SERVICE);

        const bikeDataCharacteristic =
            await ftmsService.getCharacteristic(INDOOR_BIKE_DATA);

        trainerControlPoint =
            await ftmsService.getCharacteristic(
                FITNESS_MACHINE_CONTROL_POINT
            );

        trainerControlPoint.addEventListener(
            "characteristicvaluechanged",
            handleControlPointResponse
        );

        await trainerControlPoint.startNotifications();

        bikeDataCharacteristic.addEventListener(
            "characteristicvaluechanged",
            decodeBikeData
        );

        await bikeDataCharacteristic.startNotifications();

        trainerControlled = false;

        await requestTrainerControl();

        setConnectionStatus("CONNECTED");

        // Start in free ride so the chosen drivetrain and feel apply right away.
        try {
            await switchToFreeRide();
        } catch (error) {
            console.warn("Could not start free ride after connecting:", error);
        }

        console.log("Connected to:", trainerDevice.name);

    } catch (error) {
        console.error("Bluetooth error:", error);

        setConnectionStatus("NOT CONNECTED");

        if (trainerDevice && trainerDevice.gatt.connected) {
            trainerDevice.gatt.disconnect();
        }

        alert("Could not connect to trainer: " + error.message);

    } finally {
        connectButton.disabled = false;
        updateButtonStates();
    }
}


function handleDisconnect() {
    clearCadenceAutoPauseDetection();
    autoPausedByCadence = false;
    autoPauseTransitionInProgress = false;
    autoResumeRequested = false;
    console.log("Trainer disconnected.");

    trainerServer = null;
    trainerControlPoint = null;
    trainerControlled = false;
    freeRideActive = false;
    lastFreeRideGradeSent = null;

    manualERGActive = false;
    activeStructuredWorkout = null;
    displayedStructuredWorkout = null;
    structuredWorkoutRunning = false;

    sessionStartedAt = null;
    sessionElapsedBeforePause = 0;

    currentPowerDisplay.textContent = "---";
    cadenceDisplay.textContent = "---";
    latestPowerWatts = null;
    latestCadenceRpm = null;

    setConnectionStatus("NOT CONNECTED");
    setWorkoutState("ready");

    renderStructuredWorkout();
}


// ------------------------------------------------------------
// 7A. FIT ACTIVITY RECORDING (STRUCTURED WORKOUTS ONLY)
// ------------------------------------------------------------

function ensureFitExportPanel() {
    if (fitExportPanel) return;

    fitExportPanel = document.createElement("section");
    fitExportPanel.id = "fitExportPanel";
    fitExportPanel.style.cssText = [
        "display:none",
        "margin-top:18px",
        "padding:18px",
        "border:1px solid rgba(183,243,74,.35)",
        "border-radius:14px",
        "background:#20251b"
    ].join(";");

    const heading = document.createElement("h3");
    heading.textContent = "Workout recorded";
    heading.style.marginTop = "0";

    fitExportStatus = document.createElement("p");
    fitExportStatus.id = "fitExportStatus";
    fitExportStatus.textContent = "Your FIT file is ready.";

    fitExportButton = document.createElement("button");
    fitExportButton.id = "downloadFitButton";
    fitExportButton.type = "button";
    fitExportButton.textContent = "DOWNLOAD FIT";
    fitExportButton.style.cssText = [
        "background:#b7f34a",
        "color:#171a14",
        "font-weight:700",
        "border:0",
        "border-radius:8px",
        "padding:12px 18px",
        "cursor:pointer"
    ].join(";");
    fitExportButton.addEventListener("click", downloadFitFile);

    fitExportPanel.appendChild(heading);
    fitExportPanel.appendChild(fitExportStatus);
    fitExportPanel.appendChild(fitExportButton);

    if (workoutIntervalDisplay && workoutIntervalDisplay.parentNode) {
        workoutIntervalDisplay.insertAdjacentElement("afterend", fitExportPanel);
    } else {
        document.body.appendChild(fitExportPanel);
    }
}

function hideFitExportPanel() {
    ensureFitExportPanel();
    fitExportPanel.style.display = "none";
    if (fitExportButton) fitExportButton.disabled = false;
    if (lastFitExportUrl) {
        URL.revokeObjectURL(lastFitExportUrl);
        lastFitExportUrl = null;
    }
}

function beginFitRecording(workoutName) {
    hideFitExportPanel();

    const startTime = new Date();
    fitRecording = {
        name: workoutName || "SCRUNCY Indoor Cycling Workout",
        startTime,
        samples: [],
        events: [],
        laps: [],
        currentLap: null,
        nextSecond: null,
        active: true,
        lastSampleAt: 0,
        activeTimerMs: 0,
        activeSegmentStartedAt: Date.now()
    };

    fitRecording.events.push({ timestamp: startTime, eventType: 0 });
    startFitLap(0);
    console.log("FIT recording started.");
}

function startFitLap(intervalIndex) {
    if (!fitRecording || !fitRecording.active) return;

    const interval = activeStructuredWorkout &&
        activeStructuredWorkout.intervals[intervalIndex];
    const now = new Date();
    fitRecording.currentLap = {
        intervalIndex,
        name: interval ? interval.name : `Interval ${intervalIndex + 1}`,
        startTime: now,
        endTime: null,
        activeTimerMs: 0,
        activeSegmentStartedAt: Date.now(),
        samples: []
    };
}

function closeFitLap(endTime = new Date()) {
    if (!fitRecording || !fitRecording.currentLap) return;

    const lap = fitRecording.currentLap;
    if (lap.activeSegmentStartedAt !== null) {
        lap.activeTimerMs += Math.max(0, endTime.getTime() - lap.activeSegmentStartedAt);
    }
    lap.activeSegmentStartedAt = null;
    lap.endTime = endTime;

    // Keep only laps that contain a real amount of workout time.
    if (lap.activeTimerMs > 0) {
        fitRecording.laps.push(lap);
    }
    fitRecording.currentLap = null;
}

function recordFitSample() {
    if (!fitRecording || !fitRecording.active || !structuredWorkoutRunning) return;

    const nowSecond = Math.floor(Date.now() / 1000);
    const values = {
        power: Number.isFinite(latestPowerWatts)
            ? Math.max(0, Math.min(65534, Math.round(latestPowerWatts))) : null,
        cadence: Number.isFinite(latestCadenceRpm)
            ? Math.max(0, Math.min(254, Math.round(latestCadenceRpm))) : null,
        heartRate: Number.isFinite(latestHeartRateBpm)
            ? Math.max(1, Math.min(255, Math.round(latestHeartRateBpm))) : null
    };

    const samples = fitRecording.samples;
    const last = samples[samples.length - 1];

    // Same second: just refresh the values (e.g. a late HR update).
    if (last && Math.floor(last.timestamp.getTime() / 1000) >= nowSecond) {
        if (values.power !== null) last.power = values.power;
        if (values.cadence !== null) last.cadence = values.cadence;
        if (values.heartRate !== null) last.heartRate = values.heartRate;
        return;
    }

    // Write one record for every whole second since the last one (never across
    // a pause: nextSecond is reset to null on pause/resume). Gaps over 5 s are
    // left as real gaps instead of inventing data.
    let from = fitRecording.nextSecond;
    if (from === null || nowSecond - from > 5) from = nowSecond;

    for (let s = from; s <= nowSecond; s++) {
        const sample = { timestamp: new Date(s * 1000), ...values };
        samples.push(sample);
        if (fitRecording.currentLap) fitRecording.currentLap.samples.push(sample);
    }
    fitRecording.nextSecond = nowSecond + 1;
}

function pauseFitRecording(effectivePauseTime = Date.now(), discardSamplesFrom = null) {
    if (!fitRecording || !fitRecording.active) return;

    if (discardSamplesFrom === null) {
        // Manual pause: retain the final sample at the moment the user pressed Pause.
        recordFitSample(true);
    } else {
        // Automatic pause: remove the 10-second zero-cadence detection window.
        const cutoffSecond = Math.floor(discardSamplesFrom / 1000);
        fitRecording.samples = fitRecording.samples.filter(
            sample => Math.floor(sample.timestamp.getTime() / 1000) < cutoffSecond
        );
        if (fitRecording.currentLap) {
            fitRecording.currentLap.samples =
                fitRecording.currentLap.samples.filter(
                    sample => Math.floor(sample.timestamp.getTime() / 1000) < cutoffSecond
                );
        }
    }

    const now = effectivePauseTime;
    if (fitRecording.activeSegmentStartedAt !== null) {
        fitRecording.activeTimerMs += Math.max(
            0, now - fitRecording.activeSegmentStartedAt
        );
    }
    if (fitRecording.currentLap &&
        fitRecording.currentLap.activeSegmentStartedAt !== null) {
        fitRecording.currentLap.activeTimerMs += Math.max(
            0, now - fitRecording.currentLap.activeSegmentStartedAt
        );
        fitRecording.currentLap.activeSegmentStartedAt = null;
    }
    fitRecording.activeSegmentStartedAt = null;
    fitRecording.nextSecond = null
    fitRecording.events.push({ timestamp: new Date(now), eventType: 1 });
}

function resumeFitRecording() {
    if (!fitRecording || !fitRecording.active) return;

    const now = Date.now();
    fitRecording.activeSegmentStartedAt = now;
    if (fitRecording.currentLap) {
        fitRecording.currentLap.activeSegmentStartedAt = now;
    }
    fitRecording.events.push({ timestamp: new Date(now), eventType: 0 });
    fitRecording.nextSecond = null
}

async function createFitActivityBytes(recording) {
    if (!fitEncoderModulePromise) {
        fitEncoderModulePromise = import(
            "https://esm.sh/@garmin/fitsdk@21.222.0"
        ).catch(error => {
            fitEncoderModulePromise = null;
            throw error;
        });
    }

    const module = await fitEncoderModulePromise;
    const Encoder = module.Encoder;
    const Profile = module.Profile;
    if (!Encoder || !Profile || !Profile.MesgNum) {
        throw new Error("The Garmin FIT encoder could not be loaded.");
    }

    const encoder = new Encoder();
    const start = recording.startTime;
    const end = recording.endTime;
    const elapsedSeconds = Math.max(0, (end.getTime() - start.getTime()) / 1000);
    const timerSeconds = Math.max(0, recording.activeTimerMs / 1000);

    const powerSamples = recording.samples
        .map(sample => sample.power)
        .filter(value => Number.isFinite(value));
    const cadenceSamples = recording.samples
        .map(sample => sample.cadence)
        .filter(value => Number.isFinite(value));
    const heartRateSamples = recording.samples
        .map(sample => sample.heartRate)
        .filter(value => Number.isFinite(value));

    const averagePower = powerSamples.length
        ? Math.round(powerSamples.reduce((sum, value) => sum + value, 0) / powerSamples.length)
        : undefined;
    const maximumPower = powerSamples.length ? Math.max(...powerSamples) : undefined;
    const averageCadence = cadenceSamples.length
        ? Math.round(cadenceSamples.reduce((sum, value) => sum + value, 0) / cadenceSamples.length)
        : undefined;
    const averageHeartRate = heartRateSamples.length
        ? Math.round(heartRateSamples.reduce((sum, value) => sum + value, 0) / heartRateSamples.length)
        : undefined;
    const maximumHeartRate = heartRateSamples.length
        ? Math.max(...heartRateSamples)
        : undefined;

    // File ID must be the first message in a FIT activity file.
    encoder.onMesg(Profile.MesgNum.FILE_ID, {
        type: 4,                 // activity
        manufacturer: 255,      // development
        product: 1,
        serialNumber: 0,
        timeCreated: start
    });

    const bySecond = new Map();
    recording.samples.forEach(s =>
        bySecond.set(Math.floor(s.timestamp.getTime() / 1000), s));
    const fitSamplesForExport = [...bySecond.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, s]) => s);


    // Timer events and sensor records are written in timestamp order.
    const timeline = [];
    recording.events.forEach(event => timeline.push({ kind: "event", value: event }));
    fitSamplesForExport.forEach(sample => timeline.push({ kind: "record", value: sample }));
    const sec = item => Math.floor(item.value.timestamp.getTime() / 1000);
    const rank = item => item.kind === "record" ? 1
        : (item.value.eventType === 0 ? 0 : 2);
    timeline.sort((a, b) => (sec(a) - sec(b)) || (rank(a) - rank(b)));

    for (const item of timeline) {
        if (item.kind === "event") {
            encoder.onMesg(Profile.MesgNum.EVENT, {
                timestamp: item.value.timestamp,
                event: 0,          // timer
                eventType: item.value.eventType
            });
        } else {
            const record = { timestamp: item.value.timestamp };
            if (item.value.cadence !== null) record.cadence = item.value.cadence;
            if (item.value.power !== null) record.power = item.value.power;
            if (item.value.heartRate !== null) record.heartRate = item.value.heartRate;
            encoder.onMesg(Profile.MesgNum.RECORD, record);
        }
    }

    // Write one FIT lap for every structured workout interval reached.
    // FIT summary messages are written after the record/event timeline.
    const laps = recording.laps || [];
    laps.forEach((lap, index) => {
        const lapPower = lap.samples
            .map(sample => sample.power)
            .filter(value => Number.isFinite(value));
        const lapCadence = lap.samples
            .map(sample => sample.cadence)
            .filter(value => Number.isFinite(value));
        const lapHeartRate = lap.samples
            .map(sample => sample.heartRate)
            .filter(value => Number.isFinite(value));
        const lapAverageHeartRate = lapHeartRate.length
            ? Math.round(lapHeartRate.reduce((sum, value) => sum + value, 0) / lapHeartRate.length)
            : undefined;
        const lapMaximumHeartRate = lapHeartRate.length ? Math.max(...lapHeartRate) : undefined;
        const lapAveragePower = lapPower.length
            ? Math.round(lapPower.reduce((sum, value) => sum + value, 0) / lapPower.length)
            : undefined;
        const lapMaximumPower = lapPower.length ? Math.max(...lapPower) : undefined;
        const lapAverageCadence = lapCadence.length
            ? Math.round(lapCadence.reduce((sum, value) => sum + value, 0) / lapCadence.length)
            : undefined;
        const lapElapsedSeconds = Math.max(
            0,
            (lap.endTime.getTime() - lap.startTime.getTime()) / 1000
        );

        encoder.onMesg(Profile.MesgNum.LAP, {
            messageIndex: index,
            event: 9, // FIT Event.LAP
            eventType: 1, // stop
            startTime: lap.startTime,
            totalElapsedTime: lapElapsedSeconds,
            totalMovingTime: Math.max(0, lap.activeTimerMs / 1000),
            totalTimerTime: Math.max(0, lap.activeTimerMs / 1000),
            totalCalories: caloriesFromSamples(lap.samples),
            ...(lapAverageCadence === undefined ? {} : { avgCadence: lapAverageCadence }),
            ...(lapAverageHeartRate === undefined ? {} : { avgHeartRate: lapAverageHeartRate }),
            ...(lapMaximumHeartRate === undefined ? {} : { maxHeartRate: lapMaximumHeartRate }),
            ...(lapAveragePower === undefined ? {} : { avgPower: lapAveragePower }),
            ...(lapMaximumPower === undefined ? {} : { maxPower: lapMaximumPower }),
            timestamp: lap.endTime
        });
    });

    // Required Session summary. Sport 2 = cycling, sub-sport 6 = indoor cycling.
    encoder.onMesg(Profile.MesgNum.SESSION, {
        event: 8, // FIT Event.SESSION
        eventType: 1,
        startTime: start,
        sport: 2,
        subSport: 6,
        totalElapsedTime: elapsedSeconds,
        totalMovingTime: timerSeconds,
        totalTimerTime: timerSeconds,
        totalCalories: caloriesFromSamples(recording.samples),
        ...(averageCadence === undefined ? {} : { avgCadence: averageCadence }),
        ...(averageHeartRate === undefined ? {} : { avgHeartRate: averageHeartRate }),
        ...(maximumHeartRate === undefined ? {} : { maxHeartRate: maximumHeartRate }),
        ...(averagePower === undefined ? {} : { avgPower: averagePower }),
        ...(maximumPower === undefined ? {} : { maxPower: maximumPower }),
        firstLapIndex: 0,
        numLaps: laps.length,
        timestamp: end,
        messageIndex: 0
    });

    // Required Activity summary, written last (summary-last pattern).
    encoder.onMesg(Profile.MesgNum.ACTIVITY, {
        totalTimerTime: timerSeconds,
        numSessions: 1,
        type: 0,
        event: 26, // FIT Event.ACTIVITY
        eventType: 1,
        timestamp: end
    });

    return encoder.close();
}

async function finalizeFitRecording() {
    if (!fitRecording || !fitRecording.active) return;

    recordFitSample(true);
    const now = Date.now();
    if (fitRecording.activeSegmentStartedAt !== null) {
        fitRecording.activeTimerMs += now - fitRecording.activeSegmentStartedAt;
    }
    fitRecording.activeSegmentStartedAt = null;
    fitRecording.active = false;
    fitRecording.endTime = new Date(now);
    closeFitLap(fitRecording.endTime);
    if (
        fitRecording.events.length === 0 ||
        fitRecording.events[fitRecording.events.length - 1].eventType === 0
    ) {
        fitRecording.events.push({ timestamp: fitRecording.endTime, eventType: 1 });
    }

    try {
        const bytes = await createFitActivityBytes(fitRecording);
        const blob = new Blob([bytes], { type: "application/vnd.ant.fit" });
        if (lastFitExportUrl) URL.revokeObjectURL(lastFitExportUrl);
        lastFitExportUrl = URL.createObjectURL(blob);

        ensureFitExportPanel();
        const durationSeconds = Math.round(fitRecording.activeTimerMs / 1000);
        fitExportStatus.textContent =
            "FIT file ready · " + formatTime(durationSeconds) +
            " · " + fitRecording.samples.length + " recorded data points · " +
            caloriesFromSamples(fitRecording.samples) + " kcal.";
        fitExportPanel.style.display = "block";
        fitExportPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
        console.log("FIT activity file created.");
    } catch (error) {
        console.error("Could not create FIT activity:", error);
        ensureFitExportPanel();
        fitExportStatus.textContent =
            "Could not create the FIT file: " + error.message;
        fitExportPanel.style.display = "block";
        fitExportButton.disabled = true;
    }
}

function downloadFitFile() {
    if (!lastFitExportUrl) return;

    const datePart = fitRecording && fitRecording.startTime
        ? fitRecording.startTime.toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10);
    const anchor = document.createElement("a");
    anchor.href = lastFitExportUrl;
    anchor.download = "SCRUNCY-workout-" + datePart + ".fit";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
}

// ------------------------------------------------------------
// 8. LIVE BIKE DATA
// ------------------------------------------------------------

function decodeBikeData(event) {
    const data = event.target.value;

    const flags = data.getUint16(0, true);
    let offset = 2;

    // Instantaneous speed: bit 0 = 0 means present.
    if (!(flags & (1 << 0))) {
        offset += 2;
    }

    // Average speed.
    if (flags & (1 << 1)) {
        offset += 2;
    }

    // Instantaneous cadence.
    if (flags & (1 << 2)) {
        const cadence = data.getUint16(offset, true) / 2;
        latestCadenceRpm = cadence;

        cadenceDisplay.textContent = cadence.toFixed(0);
        handleCadenceForAutomaticPause(cadence);

        if (activeStructuredWorkout && structuredWorkoutRunning) {
            const stats =
                activeStructuredWorkout.intervalStats[structuredIntervalIndex];

            if (stats) {
                stats.cadenceSum += cadence;
                stats.cadenceSamples++;
                if (!Array.isArray(stats.cadenceReadings)) {
                    stats.cadenceReadings = [];
                }
                stats.cadenceReadings.push({
                    timestamp: Date.now(),
                    cadence
                });
            }
        }

        offset += 2;
    }

    // Average cadence.
    if (flags & (1 << 3)) {
        offset += 2;
    }

    // Total distance.
    if (flags & (1 << 4)) {
        offset += 3;
    }

    // Resistance level.
    if (flags & (1 << 5)) {
        offset += 2;
    }

    // Instantaneous power.
    if (flags & (1 << 6)) {
        const power = data.getInt16(offset, true);
        latestPowerWatts = power;

        currentPowerDisplay.textContent = power;

        if (activeStructuredWorkout && structuredWorkoutRunning) {
            const stats =
                activeStructuredWorkout.intervalStats[structuredIntervalIndex];

            if (stats) {
                stats.powerSum += power;
                stats.powerSamples++;
                if (!Array.isArray(stats.powerReadings)) {
                    stats.powerReadings = [];
                }
                stats.powerReadings.push({
                    timestamp: Date.now(),
                    power
                });
            }
        }

        offset += 2;
    }

    recordFitSample();
    renderStructuredWorkout();
}


// ------------------------------------------------------------
// 9. MANUAL ERG MODE
// ------------------------------------------------------------




async function startManualERG() {
    try {
        if (!trainerControlled) {
            throw new Error("Please connect your trainer first.");
        }

        if (activeStructuredWorkout) {
            throw new Error("Stop the structured workout first.");
        }

        const watts = getTargetWatts();

        await startManualSession(watts);

        console.log("Manual ERG started (recorded session).");

    } catch (error) {
        showError(error.message);
    }
}


async function stopManualERG() {
    try {
        if (isManualSession()) {
            await stopStructuredWorkout();
            return;
        }

        if (!manualERGActive) return;

        await stopTrainer();
        await switchToFreeRide();

        manualERGActive = false;
        sessionStartedAt = null;

        setWorkoutState("ready");

        console.log("Manual ERG stopped. Simulation mode requested.");

    } catch (error) {
        showError(error.message);
        console.error(error);
    }
}


// ------------------------------------------------------------
// 10. SESSION TIMER
// ------------------------------------------------------------

function getSessionElapsedSeconds() {
    let elapsed = sessionElapsedBeforePause;

    if (sessionStartedAt !== null) {
        elapsed += (Date.now() - sessionStartedAt) / 1000;
    }

    return elapsed;
}


function updateSessionTimer() {
    sessionTimeDisplay.textContent =
        formatTime(getSessionElapsedSeconds());
}


// ------------------------------------------------------------
// 11. CUSTOM WORKOUT BUILDER
// ------------------------------------------------------------

function createIntervalRow(durationMinutes = 5, watts = 150, extra = {}) {
    const row = document.createElement("div");

    row.className = "workout-interval";
    row.innerHTML = `
        <div class="interval-inputs">
            <label>
                DURATION (MIN)
                <input
                    type="number"
                    class="interval-duration"
                    min="0.1"
                    max="240"
                    step="0.1"
                    value="${durationMinutes}"
                >
            </label>

            <label>
                TARGET POWER (W)
                <input
                    type="number"
                    class="interval-watts"
                    min="0"
                    max="2000"
                    step="1"
                    value="${watts}"
                >
            </label>

            <button type="button" class="remove-interval-button">
                REMOVE
            </button>
        </div>
    `;

    enhanceIntervalRow(row, extra);

    intervalList.appendChild(row);

    updateWorkoutSummary();
}


function getBuilderIntervals() {
    const rows = intervalList.querySelectorAll(".workout-interval");

    const intervals = [];

    rows.forEach(row => {
        const durationInput =
            row.querySelector(".interval-duration");

        const wattsInput =
            row.querySelector(".interval-watts");

        const durationMinutes = Number(durationInput.value);
        const watts = Number(wattsInput.value);

        if (
            Number.isFinite(durationMinutes) &&
            Number.isFinite(watts) &&
            durationMinutes > 0 &&
            durationMinutes <= 240 &&
            watts >= 0 &&
            watts <= 2000
        ) {
            const interval = {
                durationSeconds: Math.round(durationMinutes * 60),
                watts: Math.round(watts)
            };

            const typeSelect = row.querySelector(".interval-type");
            const endInput = row.querySelector(".interval-end-watts");
            const rowType = typeSelect ? typeSelect.value : "steady";
            const endWatts = endInput ? Number(endInput.value) : NaN;

            if (rowType === "free") {
                interval.type = "free";
                interval.name = "Free effort";
            } else if (rowType === "ramp") {
                if (!(Number.isFinite(endWatts) && endInput.value !== "" &&
                      endWatts >= 0 && endWatts <= 2000)) {
                    return;
                }
                interval.endWatts = Math.round(endWatts);
                interval.name = "Ramp";
            }

            intervals.push(interval);
        }
    });

    return intervals;
}


function updateWorkoutSummary() {
    const rows = intervalList.querySelectorAll(".workout-interval");
    const intervals = getBuilderIntervals();

    const totalSeconds = intervals.reduce(
        (sum, interval) => sum + interval.durationSeconds,
        0
    );

    intervalCountDisplay.textContent =
        rows.length + (rows.length === 1 ? " interval" : " intervals");

    workoutTotalIntervalsDisplay.textContent = rows.length;

    workoutDurationDisplay.textContent =
        formatShortTime(totalSeconds);

    updateBuilderExtras();
}


function handleIntervalListChange(event) {
    if (
        event.target.classList.contains("interval-duration") ||
        event.target.classList.contains("interval-watts") ||
        event.target.classList.contains("interval-end-watts") ||
        event.target.classList.contains("interval-type")
    ) {
        updateWorkoutSummary();
    }
}


function handleIntervalListClick(event) {
    if (event.target.classList.contains("remove-interval-button")) {
        const row = event.target.closest(".workout-interval");

        if (row) {
            row.remove();
            updateWorkoutSummary();
        }
    }
}


// ------------------------------------------------------------
// 12. SAVE AND LOAD WORKOUTS
// ------------------------------------------------------------

function loadSavedWorkouts() {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        savedWorkouts = stored ? JSON.parse(stored) : [];

        if (!Array.isArray(savedWorkouts)) {
            savedWorkouts = [];
        }

    } catch (error) {
        console.error("Could not load saved workouts:", error);
        savedWorkouts = [];
    }

    renderSavedWorkouts();
}


function saveWorkoutsToStorage() {
    localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(savedWorkouts)
    );
}


function saveWorkout() {
    const name = workoutNameInput.value.trim();
    const intervals = getBuilderIntervals();

    if (!name) {
        alert("Please enter a workout name.");
        return;
    }

    if (intervals.length === 0) {
        alert("Please add at least one valid interval.");
        return;
    }

    const workout = {
        id: Date.now().toString(),
        name,
        description: workoutDescriptionInput
            ? workoutDescriptionInput.value.trim() : "",
        intervals
    };

    savedWorkouts.push(workout);

    saveWorkoutsToStorage();
    renderSavedWorkouts();

    alert("Workout saved successfully.");

    workoutNameInput.value = "";
    if (workoutDescriptionInput) workoutDescriptionInput.value = "";
}


function renderSavedWorkouts() {
    savedWorkoutList.innerHTML = "";

    if (savedWorkouts.length === 0) {
        const message = document.createElement("p");
        message.textContent = "No saved workouts yet.";
        savedWorkoutList.appendChild(message);
        return;
    }

    savedWorkouts.forEach(workout => {
        const card = document.createElement("div");
        card.className = "saved-workout";

        const title = document.createElement("h4");
        title.textContent = workout.name;

        const details = document.createElement("p");

        const totalSeconds = workout.intervals.reduce(
            (sum, interval) => sum + interval.durationSeconds,
            0
        );

        details.textContent =
            workout.intervals.length +
            " intervals · " +
            formatShortTime(totalSeconds);

        const startButton = document.createElement("button");
        startButton.textContent = "START WORKOUT";
        startButton.className = "start-button";
        startButton.dataset.action = "start";
        startButton.dataset.id = workout.id;

        const loadButton = document.createElement("button");
        loadButton.textContent = "LOAD";
        loadButton.dataset.action = "load";
        loadButton.dataset.id = workout.id;

        const deleteButton = document.createElement("button");
        deleteButton.textContent = "DELETE";
        deleteButton.className = "stop-button";
        deleteButton.dataset.action = "delete";
        deleteButton.dataset.id = workout.id;

        const actions = document.createElement("div");
        actions.className = "saved-workout-actions";

        actions.appendChild(startButton);
        actions.appendChild(loadButton);
        actions.appendChild(deleteButton);

        card.appendChild(title);
        card.appendChild(details);
        card.appendChild(actions);

        savedWorkoutList.appendChild(card);
    });
}


function handleSavedWorkoutClick(event) {
    const button = event.target.closest("button[data-action]");

    if (!button) {
        return;
    }

    const id = button.dataset.id;
    const action = button.dataset.action;

    const workout = savedWorkouts.find(item => item.id === id);

    if (!workout && action !== "delete") {
        return;
    }

    if (action === "start") {
        startStructuredWorkout(workout);
    }

    if (action === "load") {
        loadWorkoutIntoBuilder(workout);
    }

    if (action === "delete") {
        const confirmed = confirm("Delete this saved workout?");

        if (confirmed) {
            savedWorkouts = savedWorkouts.filter(
                item => item.id !== id
            );

            saveWorkoutsToStorage();
            renderSavedWorkouts();
        }
    }
}


function loadWorkoutIntoBuilder(workout) {
    workoutNameInput.value = workout.name;
    if (workoutDescriptionInput) {
        workoutDescriptionInput.value = workout.description || "";
    }
    intervalList.innerHTML = "";

    workout.intervals.forEach(interval => {
        createIntervalRow(
            interval.durationSeconds / 60,
            interval.watts,
            { type: interval.type, endWatts: interval.endWatts }
        );
    });

    updateWorkoutSummary();

    window.scrollTo({
        top: intervalList.getBoundingClientRect().top + window.scrollY,
        behavior: "smooth"
    });
}


// ------------------------------------------------------------
// 13. STRUCTURED WORKOUT DISPLAY
// ------------------------------------------------------------

function getIntervalAverage(sum, samples) {
    if (samples === 0) {
        return "--";
    }

    return Math.round(sum / samples);
}


function getStructuredWorkoutElapsedSeconds() {
    if (!activeStructuredWorkout) {
        return 0;
    }

    let elapsed = 0;

    for (
        let i = 0;
        i < structuredIntervalIndex;
        i++
    ) {
        elapsed += activeStructuredWorkout.intervals[i].durationSeconds;
    }

    const currentInterval =
        activeStructuredWorkout.intervals[structuredIntervalIndex];

    if (currentInterval) {
        const totalDurationMs =
            currentInterval.durationSeconds * 1000;

        let currentElapsedMs =
            totalDurationMs - structuredIntervalRemainingMs;

        if (structuredWorkoutRunning && structuredIntervalStartedAt !== null) {
            currentElapsedMs =
                totalDurationMs -
                Math.max(
                    0,
                    structuredIntervalRemainingMs -
                    (Date.now() - structuredIntervalStartedAt)
                );
        }

        elapsed += Math.max(0, currentElapsedMs / 1000);
    }

    return elapsed;
}


function getWorkoutOverallAverages(workout) {
    const stats = workout.intervalStats || [];

    const totals = stats.reduce((result, intervalStats) => {
        result.powerSum += intervalStats.powerSum || 0;
        result.powerSamples += intervalStats.powerSamples || 0;
        result.cadenceSum += intervalStats.cadenceSum || 0;
        result.cadenceSamples += intervalStats.cadenceSamples || 0;
        result.heartRateSum += intervalStats.heartRateSum || 0;
        result.heartRateSamples += intervalStats.heartRateSamples || 0;
        return result;
    }, {
        powerSum: 0,
        powerSamples: 0,
        cadenceSum: 0,
        cadenceSamples: 0,
        heartRateSum: 0,
        heartRateSamples: 0
    });

    return {
        power: getIntervalAverage(totals.powerSum, totals.powerSamples),
        cadence: getIntervalAverage(totals.cadenceSum, totals.cadenceSamples),
        heartRate: getIntervalAverage(totals.heartRateSum, totals.heartRateSamples)
    };
}


function getStructuredIntervalElapsedSeconds(workout, index) {
    const interval = workout.intervals[index];

    if (!interval) {
        return 0;
    }

    if (workout.completed) {
        return interval.durationSeconds;
    }

    // A workout that was stopped: show how far each interval got.
    if (activeStructuredWorkout !== workout &&
        Number.isFinite(workout.stoppedAtSeconds)) {
        const before = workout.intervals
            .slice(0, index)
            .reduce((sum, item) => sum + item.durationSeconds, 0);
        return Math.min(
            interval.durationSeconds,
            Math.max(0, workout.stoppedAtSeconds - before)
        );
    }

    // Intervals before the current one have been completed.
    if (activeStructuredWorkout === workout && index < structuredIntervalIndex) {
        return interval.durationSeconds;
    }

    // Future intervals have not started yet.
    if (activeStructuredWorkout !== workout || index > structuredIntervalIndex) {
        return 0;
    }

    const totalDurationMs = interval.durationSeconds * 1000;

    if (structuredWorkoutRunning && structuredIntervalStartedAt !== null) {
        return Math.min(
            interval.durationSeconds,
            Math.max(
                0,
                (totalDurationMs - structuredIntervalRemainingMs +
                    (Date.now() - structuredIntervalStartedAt)) / 1000
            )
        );
    }

    // The current interval is paused.
    return Math.min(
        interval.durationSeconds,
        Math.max(0, (totalDurationMs - structuredIntervalRemainingMs) / 1000)
    );
}


async function handleStructuredDurationChange(input, interval, index, workout) {
    const minutes = Number(input.value);

    if (
        !Number.isFinite(minutes) ||
        minutes < 0.1 ||
        minutes > 240
    ) {
        input.value = (interval.durationSeconds / 60).toFixed(1);
        showError("Interval duration must be between 0.1 and 240 minutes.");
        return;
    }

    const newDurationSeconds = Math.round(minutes * 60);
    const oldDurationSeconds = interval.durationSeconds;

    if (newDurationSeconds === oldDurationSeconds) {
        input.value = (interval.durationSeconds / 60).toFixed(1);
        return;
    }

    // If this is the current interval, preserve the time already elapsed and
    // adjust only the remaining time to match the newly entered total.
    if (activeStructuredWorkout === workout && index === structuredIntervalIndex) {
        let elapsedMs = oldDurationSeconds * 1000 - structuredIntervalRemainingMs;

        if (structuredWorkoutRunning && structuredIntervalStartedAt !== null) {
            elapsedMs += Date.now() - structuredIntervalStartedAt;
        }

        elapsedMs = Math.max(0, elapsedMs);
        interval.durationSeconds = newDurationSeconds;
        structuredIntervalRemainingMs = Math.max(
            0,
            newDurationSeconds * 1000 - elapsedMs
        );

        if (structuredWorkoutRunning) {
            structuredIntervalStartedAt = Date.now();
        }
    } else {
        interval.durationSeconds = newDurationSeconds;
    }

    input.value = (interval.durationSeconds / 60).toFixed(1);
    renderStructuredWorkout();
    console.log(
        "Interval", index + 1,
        "duration updated to", interval.durationSeconds, "seconds."
    );
}


async function handleStructuredTargetPowerChange(input, interval, index, workout) {
    const newWatts = Number(input.value);

    if (
        !Number.isFinite(newWatts) ||
        !Number.isInteger(newWatts) ||
        newWatts < 0 ||
        newWatts > 2000
    ) {
        input.value = interval.watts;
        showError("Target power must be a whole number between 0 and 2000 watts.");
        return;
    }

    if (interval.type === "free") {
        input.value = interval.watts;
        return;
    }

    const previousWatts = interval.watts;
    interval.watts = newWatts;

    const title = input.closest(".workout-interval")?.querySelector("h4");
    if (title) {
        title.textContent =
            "Interval " + (index + 1) +
            " · " + formatShortTime(interval.durationSeconds);
    }

    // Only send a new command when this is the currently running interval.
    // Future intervals use the updated value when they start. A paused
    // interval uses it when resumeStructuredWorkout() reapplies its target.
    if (
        activeStructuredWorkout === workout &&
        structuredWorkoutRunning &&
        index === structuredIntervalIndex
    ) {
        input.disabled = true;

        try {
            await setTrainerPower(
                getIntervalWattsAt(interval, getCurrentIntervalElapsedMs())
            );
            console.log("Current interval target updated to", newWatts, "W.");
        } catch (error) {
            interval.watts = previousWatts;
            input.value = previousWatts;
            showError("Could not update trainer power: " + error.message);
        } finally {
            input.disabled = false;
            renderStructuredWorkout();
        }
    }
}


function renderStructuredWorkout() {
    const workout =
        activeStructuredWorkout || displayedStructuredWorkout;

    if (!workout) {
        workoutProgressDisplay.textContent = "0%";
        workoutProgressBar.style.width = "0%";
        workoutIntervalDisplay._renderedWorkout = null;
        workoutIntervalDisplay.innerHTML = `
            <p class="card-description">
                Choose a saved workout to get started.
            </p>
        `;
        return;
    }

    const totalDuration = workout.intervals.reduce(
        (sum, interval) => sum + interval.durationSeconds,
        0
    );

    let elapsed = 0;

    if (activeStructuredWorkout) {
        elapsed = getStructuredWorkoutElapsedSeconds();
    } else if (workout.completed) {
        elapsed = totalDuration;
    } else if (Number.isFinite(workout.stoppedAtSeconds)) {
        elapsed = Math.min(totalDuration, workout.stoppedAtSeconds);
    }

    const progress = totalDuration > 0
        ? Math.min(100, Math.round((elapsed / totalDuration) * 100))
        : 0;

    workoutProgressDisplay.textContent = progress + "%";
    workoutProgressBar.style.width = progress + "%";

    // Build the player only when the displayed workout changes. The timer
    // refreshes this function every 200 ms, so keeping the same input elements
    // prevents the target-power fields from losing focus while being edited.
    if (
        workoutIntervalDisplay._renderedWorkout !== workout ||
        workoutIntervalDisplay.children.length !== workout.intervals.length + 2
    ) {
        workoutIntervalDisplay.innerHTML = "";

        const heading = document.createElement("h3");
        heading.className = "structured-workout-heading";
        workoutIntervalDisplay.appendChild(heading);

        const overallStatistics = document.createElement("div");
        overallStatistics.className = "interval-statistics overall-statistics";

        const overallPower = document.createElement("div");
        const overallPowerLabel = document.createElement("small");
        const overallPowerValue = document.createElement("strong");
        overallPowerLabel.textContent = "OVERALL AVERAGE POWER";
        overallPower.appendChild(overallPowerLabel);
        overallPower.appendChild(overallPowerValue);

        const overallCadence = document.createElement("div");
        const overallCadenceLabel = document.createElement("small");
        const overallCadenceValue = document.createElement("strong");
        overallCadenceLabel.textContent = "OVERALL AVERAGE CADENCE";
        overallCadence.appendChild(overallCadenceLabel);
        overallCadence.appendChild(overallCadenceValue);

        overallStatistics.appendChild(overallPower);
        overallStatistics.appendChild(overallCadence);

        const overallHeartRate = document.createElement("div");
        const overallHeartRateLabel = document.createElement("small");
        const overallHeartRateValue = document.createElement("strong");
        overallHeartRateLabel.textContent = "OVERALL AVERAGE HR";
        overallHeartRate.append(overallHeartRateLabel, overallHeartRateValue);
        overallStatistics.appendChild(overallHeartRate);

        workoutIntervalDisplay.appendChild(overallStatistics);

        workout.intervals.forEach((interval, index) => {
            const card = document.createElement("div");
            card.className = "workout-interval";
            const title = document.createElement("h4");
            card.appendChild(title);

            const typeBadge = document.createElement("span");
            typeBadge.className = "structured-type-badge view-hidden";
            card.appendChild(typeBadge);

            const targetLabel = document.createElement("label");
            targetLabel.className = "structured-target-label";
            targetLabel.textContent = "TARGET POWER (W)";

            const targetInput = document.createElement("input");
            targetInput.type = "number";
            targetInput.className = "structured-target-watts";
            targetInput.min = "0";
            targetInput.max = "2000";
            targetInput.step = "1";
            targetInput.value = interval.watts;
            targetInput.setAttribute("aria-label", "Target power for interval " + (index + 1));
            targetInput.addEventListener("change", () => {
                handleStructuredTargetPowerChange(
                    targetInput,
                    interval,
                    index,
                    workout
                );
            });
            targetLabel.appendChild(targetInput);
            card.appendChild(targetLabel);

            const endLabel = document.createElement("label");
            endLabel.className = "structured-target-label structured-end-label view-hidden";
            endLabel.textContent = "END POWER (W)";

            const endInput = document.createElement("input");
            endInput.type = "number";
            endInput.className = "structured-target-watts structured-end-watts";
            endInput.min = "0";
            endInput.max = "2000";
            endInput.step = "1";
            endInput.value = Number.isFinite(interval.endWatts)
                ? interval.endWatts : interval.watts;
            endInput.setAttribute("aria-label", "End power for interval " + (index + 1));
            endInput.addEventListener("change", () => {
                handleStructuredEndPowerChange(endInput, interval, index, workout);
            });
            endLabel.appendChild(endInput);
            card.appendChild(endLabel);

            const freeNote = document.createElement("p");
            freeNote.className = "structured-free-note card-description view-hidden";
            freeNote.textContent = "Free effort: no target power, you set the pace.";
            card.appendChild(freeNote);

            const durationLabel = document.createElement("label");
            durationLabel.className = "structured-duration-label";
            durationLabel.textContent = "DURATION (MIN)";

            const durationInput = document.createElement("input");
            durationInput.type = "number";
            durationInput.className = "structured-duration-minutes";
            durationInput.min = "0.1";
            durationInput.max = "240";
            durationInput.step = "0.1";
            durationInput.value = (interval.durationSeconds / 60).toFixed(1);
            durationInput.setAttribute("aria-label", "Duration in minutes for interval " + (index + 1));
            durationInput.addEventListener("change", () => {
                handleStructuredDurationChange(
                    durationInput,
                    interval,
                    index,
                    workout
                );
            });
            durationLabel.appendChild(durationInput);
            card.appendChild(durationLabel);




            const intervalTime = document.createElement("div");
            intervalTime.className = "structured-interval-time";
            const intervalTimeLabel = document.createElement("small");
            intervalTimeLabel.textContent = "TIME ELAPSED / TOTAL";
            const intervalTimeValue = document.createElement("strong");
            intervalTime.appendChild(intervalTimeLabel);
            intervalTime.appendChild(intervalTimeValue);
            card.appendChild(intervalTime);

            // Live HR and total workout progress directly below Duration.
            const footer = document.createElement("div");
            footer.className = "interval-live-progress-footer";

            footer.style.cssText = `
                display: grid;
                grid-template-columns: repeat(3, minmax(0, 1fr));
                width: 100%;
                box-sizing: border-box;
                gap: 12px;
                margin: 14px 0 16px 0;
                align-self: stretch;
            `;

            const liveHeartRate = document.createElement("div");
            liveHeartRate.className = "interval-live-heart-rate";

            liveHeartRate.style.cssText = `
                display: flex;
                flex-direction: column;
                justify-content: center;
                gap: 7px;
                min-width: 112px;
                padding: 12px 15px;
                box-sizing: border-box;
                border: 1px solid var(--border-color, rgba(127,127,127,0.2));
                border-radius: 12px;
                background: var(--surface-secondary, rgba(127,127,127,0.06));
            `;

            const liveHeartRateLabel = document.createElement("small");
            liveHeartRateLabel.textContent = "♥  LIVE HR";
            liveHeartRateLabel.style.cssText = `
                font-size: 11px;
                font-weight: 600;
                letter-spacing: 0.7px;
                color: var(--text-secondary, #888);
            `;

            const liveHeartRateValue = document.createElement("strong");
            liveHeartRateValue.textContent = "--- BPM";
            liveHeartRateValue.style.cssText = `
                font-size: 15px;
                line-height: 1.2;
                font-weight: 650;
                font-variant-numeric: tabular-nums;
            `;

            liveHeartRate.append(liveHeartRateLabel, liveHeartRateValue);

            const progressPanel = document.createElement("div");
            progressPanel.className = "interval-total-progress";

            progressPanel.style.cssText = `
                display: flex;
                flex-direction: column;
                justify-content: center;
                gap: 4px;
                width: 145px;
                min-width: 130px;
                padding: 6px 8px;
                box-sizing: border-box;
                border: 1px solid var(--border-color, rgba(127,127,127,0.2));
                border-radius: 8px;
                background: var(--surface-secondary, rgba(127,127,127,0.06));
                font-size: 12px;
            `;

            const progressHeader = document.createElement("div");
            progressHeader.style.cssText = `
                display: flex;
                justify-content: space-between;
                align-items: center;
                gap: 10px;
            `;

            const progressLabel = document.createElement("small");
            progressLabel.textContent = "TOTAL WORKOUT";
            progressLabel.style.cssText = `
                font-size: 11px;
                font-weight: 600;
                letter-spacing: 0.7px;
                color: var(--text-secondary, #888);
            `;

            const progressText = document.createElement("strong");
            progressText.className = "interval-total-progress-text";
            progressText.textContent = "0%";
            progressText.style.cssText = `
                font-size: 15px;
                font-variant-numeric: tabular-nums;
            `;

            progressHeader.append(progressLabel, progressText);

            const progressTrack = document.createElement("div");
            progressTrack.style.cssText = `
                height: 5px;
                width: 100%;
                overflow: hidden;
                border-radius: 999px;
                background: rgba(127,127,127,0.2);
            `;

            const progressFill = document.createElement("div");
            progressFill.className = "interval-total-progress-fill";
            progressFill.style.cssText = `
                height: 100%;
                width: 0%;
                border-radius: inherit;
                background: var(--accent-color, #16a085);
                transition: width 180ms linear;
            `;

            progressTrack.appendChild(progressFill);
            progressPanel.append(progressHeader, progressTrack);

            intervalTime.style.cssText += `
                width: 100%;
                min-width: 0;
                box-sizing: border-box;
            `;

            liveHeartRate.style.cssText += `
                width: 100%;
                min-width: 0;
                box-sizing: border-box;
            `;

            progressPanel.style.cssText += `
                width: 100%;
                min-width: 0;
                box-sizing: border-box;
            `;

            footer.append(intervalTime, liveHeartRate, progressPanel);

            // Add directly below Duration.
            card.appendChild(footer);

            const statistics = document.createElement("div");
            statistics.className = "interval-statistics";

            const power = document.createElement("div");
            const powerLabel = document.createElement("small");
            const powerValue = document.createElement("strong");
            powerLabel.textContent = "AVERAGE POWER";
            power.appendChild(powerLabel);
            power.appendChild(powerValue);

            const cadence = document.createElement("div");
            const cadenceLabel = document.createElement("small");
            const cadenceValue = document.createElement("strong");
            cadenceLabel.textContent = "AVERAGE CADENCE";
            cadence.appendChild(cadenceLabel);
            cadence.appendChild(cadenceValue);

            const heartRate = document.createElement("div");
            const heartRateLabel = document.createElement("small");
            const heartRateValue = document.createElement("strong");
            heartRateLabel.textContent = "AVERAGE HR";
            heartRate.append(heartRateLabel, heartRateValue);

            statistics.appendChild(power);
            statistics.appendChild(cadence);
            statistics.appendChild(heartRate);
            card.appendChild(statistics);


            workoutIntervalDisplay.appendChild(card);
        });

        workoutIntervalDisplay._renderedWorkout = workout;
    }

    const heading = workoutIntervalDisplay.querySelector(
        ".structured-workout-heading"
    );
    heading.textContent = workout.name;

    const overallAverages = getWorkoutOverallAverages(workout);
    const overallValues = workoutIntervalDisplay.querySelectorAll(
        ".overall-statistics strong"
    );
    overallValues[0].textContent = overallAverages.power + " W";
    overallValues[1].textContent = overallAverages.cadence + " RPM";
    overallValues[2].textContent = overallAverages.heartRate > 0
        ? overallAverages.heartRate + " BPM"
        : "--";

    const cards = workoutIntervalDisplay.querySelectorAll(
        ".workout-interval"
    );

    cards.forEach((card, index) => {
        const interval = workout.intervals[index];
        const stats = workout.intervalStats
            ? workout.intervalStats[index]
            : null;

        card.classList.toggle(
            "active",
            Boolean(activeStructuredWorkout) && index === structuredIntervalIndex
        );
        card.classList.toggle(
            "completed",
            Boolean(workout.completed) ||
            (Boolean(activeStructuredWorkout) && index < structuredIntervalIndex)
        );
        const footer = card.querySelector(".interval-live-progress-footer");
        const selectedProgressCard =
            activeStructuredWorkout &&
            !workout.completed &&
            index === structuredIntervalIndex;
        footer.style.display = selectedProgressCard ? "grid" : "none";
        footer.style.gridTemplateColumns = workout.manual ? "1fr 1fr" : "2fr 1fr 1fr";
        footer.style.gridColumn = "1 / -1";
        footer.style.width = "100%";
        footer.style.maxWidth = "100%";
        footer.style.boxSizing = "border-box";
        footer.style.justifyContent = "stretch";
        footer.querySelectorAll(
    ".interval-live-heart-rate, .interval-total-progress, .structured-interval-time"
        ).forEach(panel => {
            panel.style.width = "100%";
            panel.style.minWidth = "0";
            panel.style.maxWidth = "none";
            panel.style.boxSizing = "border-box";
        });
        const liveValue = footer.querySelector(".interval-live-heart-rate strong");
        liveValue.textContent = latestHeartRateBpm === null
            ? "--- BPM"
            : latestHeartRateBpm + " BPM";
        const progressText = footer.querySelector(".interval-total-progress-text");
        const progressFill = footer.querySelector(".interval-total-progress-fill");
        progressText.textContent = progress + "%";
        progressFill.style.width = progress + "%";

        card.querySelector("h4").textContent = workout.manual
            ? (workout.freeRide ? "Free ride" : "Manual ERG")
            : "Interval " + (index + 1) +
              (interval.name ? " · " + interval.name : "") +
              " · " + formatShortTime(interval.durationSeconds);

        const targetInput = card.querySelector(".structured-target-watts");
        // Do not overwrite the value while the user is actively typing.
        if (document.activeElement !== targetInput) {
            targetInput.value = interval.watts;
        }
        updateIntervalCardKind(card, interval);

        const durationInput = card.querySelector(".structured-duration-minutes");
        if (document.activeElement !== durationInput) {
            durationInput.value = (interval.durationSeconds / 60).toFixed(1);
        }

        const intervalElapsed = getStructuredIntervalElapsedSeconds(workout, index);
        const intervalTimeValue = card.querySelector(
            ".structured-interval-time strong"
        );
        intervalTimeValue.textContent = workout.manual
            ? formatTime(intervalElapsed)
            : formatShortTime(intervalElapsed) +
              " / " +
              formatShortTime(interval.durationSeconds);
        intervalTimeValue.previousElementSibling.textContent = workout.manual
            ? "TIME ELAPSED"
            : "TIME ELAPSED / TOTAL";

        const values = card.querySelectorAll(".interval-statistics strong");
        values[0].textContent = stats
            ? getIntervalAverage(stats.powerSum, stats.powerSamples) + " W"
            : "--";
        values[1].textContent = stats
            ? getIntervalAverage(stats.cadenceSum, stats.cadenceSamples) + " RPM"
            : "--";
        values[2].textContent = stats && stats.heartRateSamples
            ? getIntervalAverage(stats.heartRateSum, stats.heartRateSamples) + " BPM"
            : "--";
    });
}

// ------------------------------------------------------------
// 14. STRUCTURED WORKOUT PLAYER
// ------------------------------------------------------------

async function startStructuredWorkout(workout) {
    try {
        if (!trainerControlled) {
            throw new Error("Please connect your trainer first.");
        }

        if (manualERGActive) {
            throw new Error("Stop manual ERG mode before starting a workout.");
        }

        if (activeStructuredWorkout) {
            throw new Error("A workout is already running.");
        }

        if (!workout || !workout.intervals || workout.intervals.length === 0) {
            throw new Error("This workout has no intervals.");
        }

        const copiedIntervals = workout.intervals.map(interval => ({
            durationSeconds: Number(interval.durationSeconds),
            watts: Number(interval.watts),
            ...copyIntervalExtras(interval)
        }));

        if (copiedIntervals.some(interval =>
            !Number.isFinite(interval.durationSeconds) ||
            interval.durationSeconds <= 0 ||
            !Number.isFinite(interval.watts) ||
            interval.watts < 0
        )) {
            throw new Error("This workout contains an invalid interval.");
        }

        clearCadenceAutoPauseDetection();
        autoPausedByCadence = false;
        autoPauseTransitionInProgress = false;
        autoResumeRequested = false;

        activeStructuredWorkout = {
            name: workout.name,
            intervals: copiedIntervals,
            intervalStats: copiedIntervals.map(() => ({
                powerSum: 0,
                powerSamples: 0,
                powerReadings: [],
                cadenceSum: 0,
                cadenceSamples: 0,
                cadenceReadings: [],
                heartRateSum: 0,
                heartRateSamples: 0
            })),
            completed: false,
            test: workout.test || null,
            manual: Boolean(workout.manual),
            freeRide: Boolean(workout.freeRide),
            description: workout.description || ""
        };

        displayedStructuredWorkout = activeStructuredWorkout;

        structuredIntervalIndex = 0;
        structuredWorkoutRunning = false;
        structuredIntervalStartedAt = null;
        advancingInterval = false;

        sessionElapsedBeforePause = 0;
        sessionStartedAt = null;

        const firstInterval = activeStructuredWorkout.intervals[0];

        structuredIntervalRemainingMs =
            firstInterval.durationSeconds * 1000;

        renderStructuredWorkout();

        await startTrainerForInterval(firstInterval, 0);

        structuredWorkoutRunning = true;
        structuredIntervalStartedAt = Date.now();
        sessionStartedAt = Date.now();
        beginFitRecording(workout.name);

        setWorkoutState("running");

        // Automatically scroll to Training 1 when the workout starts.
        const firstIntervalCard = workoutIntervalDisplay.querySelector(
            ".workout-interval"
        );

        if (firstIntervalCard) {
            firstIntervalCard.scrollIntoView({
                behavior: "smooth",
                block: "center"
            });
        }
        console.log("Structured workout started:", workout.name);

    } catch (error) {
        activeStructuredWorkout = null;
        structuredWorkoutRunning = false;
        structuredIntervalStartedAt = null;
        sessionStartedAt = null;

        setWorkoutState("ready");
        renderStructuredWorkout();

        showError(error.message);
    }
}


async function pauseStructuredWorkout(options = {}) {
    try {
        if (!activeStructuredWorkout || !structuredWorkoutRunning) {
            return;
        }

        const automatic = options.automatic === true;
        const now = Date.now();
        const effectivePauseTime = automatic
            ? Math.min(now, options.effectivePauseTime || now)
            : now;

        // Keep interval timing correct if zero cadence began just before an interval
        // boundary. The overall session/FIT pause can still be backdated.
        const intervalPauseTime = Math.max(
            structuredIntervalStartedAt ?? effectivePauseTime,
            effectivePauseTime
        );
        const intervalElapsed = intervalPauseTime - structuredIntervalStartedAt;

        structuredIntervalRemainingMs = Math.max(
            0,
            structuredIntervalRemainingMs - intervalElapsed
        );

        sessionElapsedBeforePause +=
            Math.max(0, effectivePauseTime - sessionStartedAt) / 1000;

        sessionStartedAt = null;
        if (automatic) {
            removeZeroCadencePowerFromWorkout(effectivePauseTime);
        }

        pauseFitRecording(
            effectivePauseTime,
            automatic ? effectivePauseTime : null
        );
        structuredIntervalStartedAt = null;
        structuredWorkoutRunning = false;

        if (automatic) {
            autoPausedByCadence = true;
            autoPauseTransitionInProgress = true;
            autoResumeRequested = false;
        }

        await stopTrainer();
        await switchToFreeRide();

        setWorkoutState("paused");
        renderStructuredWorkout();

        console.log(automatic
            ? "Workout automatically paused after 10 seconds at zero cadence."
            : "Workout paused.");

        if (automatic) {
            autoPauseTransitionInProgress = false;
            if (autoResumeRequested && latestCadenceRpm > 0) {
                autoResumeRequested = false;
                await resumeStructuredWorkout();
            }
        }
    } catch (error) {
        autoPauseTransitionInProgress = false;
        showError(error.message);
    }
}


async function resumeStructuredWorkout() {
    try {
        if (!activeStructuredWorkout || structuredWorkoutRunning) {
            return;
        }

        const interval =
            activeStructuredWorkout.intervals[structuredIntervalIndex];

        if (!interval) {
            return;
        }

        await startTrainerForInterval(
            interval,
            interval.durationSeconds * 1000 - structuredIntervalRemainingMs
        );

        structuredIntervalStartedAt = Date.now();
        sessionStartedAt = Date.now();
        structuredWorkoutRunning = true;
        autoPausedByCadence = false;
        autoResumeRequested = false;
        clearCadenceAutoPauseDetection();
        resumeFitRecording();

        setWorkoutState("running");

        console.log("Workout resumed.");

    } catch (error) {
        showError(error.message);
    }
}


async function advanceStructuredInterval() {
    if (!activeStructuredWorkout || advancingInterval) {
        return;
    }

    advancingInterval = true;

    try {
        // End the previous interval's lap at the interval boundary.
        recordFitSample(true);
        closeFitLap(new Date());
        structuredIntervalIndex++;

        if (
            structuredIntervalIndex >=
            activeStructuredWorkout.intervals.length
        ) {
            await finishStructuredWorkout();
            return;
        }

        const nextInterval =
            activeStructuredWorkout.intervals[structuredIntervalIndex];

        structuredIntervalRemainingMs =
            nextInterval.durationSeconds * 1000;

        await applyIntervalTarget(nextInterval, 0);

        structuredIntervalStartedAt = Date.now();
        startFitLap(structuredIntervalIndex);

        renderStructuredWorkout();

        // Bring the newly started interval into view without repeatedly
        // scrolling during the normal 200 ms workout display refresh.
        const intervalCards = workoutIntervalDisplay.querySelectorAll(
            ".workout-interval"
        );
        const activeCard = intervalCards[structuredIntervalIndex];
        if (activeCard) {
            activeCard.scrollIntoView({ behavior: "smooth", block: "center" });
        }

        console.log(
            "Starting interval",
            structuredIntervalIndex + 1,
            "at",
            nextInterval.watts,
            "W"
        );

    } catch (error) {
        showError(error.message);
        await stopStructuredWorkout();
    } finally {
        advancingInterval = false;
    }
}



async function finishStructuredWorkout() {
    clearCadenceAutoPauseDetection();
    autoPausedByCadence = false;
    autoPauseTransitionInProgress = false;
    autoResumeRequested = false;
    if (!activeStructuredWorkout) {
        return;
    }

    const completedWorkout = activeStructuredWorkout;

    // Freeze the workout clock and capture its final sensor sample.
    recordFitSample(true);
    if (sessionStartedAt !== null) {
        sessionElapsedBeforePause += (Date.now() - sessionStartedAt) / 1000;
    }
    sessionStartedAt = null;
    structuredWorkoutRunning = false;
    structuredIntervalStartedAt = null;

    // Finish the FIT activity before stopping the trainer.
    await finalizeFitRecording();
    showTestResultIfNeeded(completedWorkout, false);

    try {
        await stopTrainer();
        await switchToFreeRide();
    } catch (error) {
        console.error("Could not stop trainer or switch to free ride:", error);
    }

    completedWorkout.completed = true;

    activeStructuredWorkout = null;
    displayedStructuredWorkout = completedWorkout;

    sessionStartedAt = null;

    setWorkoutState("completed");

    renderStructuredWorkout();

    console.log("Workout completed. Free ride mode.");
}



async function stopStructuredWorkout() {
    clearCadenceAutoPauseDetection();
    autoPausedByCadence = false;
    autoPauseTransitionInProgress = false;
    autoResumeRequested = false;
    if (!activeStructuredWorkout) {
        return;
    }

    const stoppedWorkout = activeStructuredWorkout;
    // Remember how far the workout got, so the home page can show it.
    stoppedWorkout.stoppedAtSeconds = getStructuredWorkoutElapsedSeconds();

    // Freeze the workout clock and save the completed portion as a FIT activity.
    recordFitSample(true);
    if (sessionStartedAt !== null) {
        sessionElapsedBeforePause += (Date.now() - sessionStartedAt) / 1000;
    }
    sessionStartedAt = null;
    structuredWorkoutRunning = false;
    structuredIntervalStartedAt = null;
    await finalizeFitRecording();
    showTestResultIfNeeded(stoppedWorkout, true);

    try {
        await stopTrainer();
        await switchToFreeRide();
    } catch (error) {
        console.error("Could not stop trainer or switch to free ride:", error);
    }

    activeStructuredWorkout = null;
    displayedStructuredWorkout = stoppedWorkout;

    setWorkoutState("ready");

    renderStructuredWorkout();

    console.log("Workout stopped. Free ride mode.");
}



// ------------------------------------------------------------
// 15. WORKOUT TIMER TICK
// ------------------------------------------------------------

async function updateWorkoutTimer() {
    updateSessionTimer();
    syncTargetAdjustControls();
    renderLiveRide();
    syncManualSession();
    renderHomeProfile();
    updateCaloriesDisplays();
    watchWorkoutEnd();
    trackFreeRideCadence();
    updateFreeRideResistance();
    updateFreeRideUi();

    if (!activeStructuredWorkout || !structuredWorkoutRunning) {
        return;
    }
    recordFitSample();
    updateLiveTargetAndRamp();

    const elapsedSinceIntervalStart =
        Date.now() - structuredIntervalStartedAt;

    const remaining =
        structuredIntervalRemainingMs - elapsedSinceIntervalStart;

    if (remaining <= 0) {
        await advanceStructuredInterval();
    }

    renderStructuredWorkout();
}


// ------------------------------------------------------------
// 16. BUTTON EVENT LISTENERS
// ------------------------------------------------------------

connectButton.addEventListener("click", connectTrainer);

decreaseButton.addEventListener("click", () => {
    const current = Number(targetWattsInput.value) || 0;

    targetWattsInput.value = Math.max(0, current - 5);
});

increaseButton.addEventListener("click", () => {
    const current = Number(targetWattsInput.value) || 0;

    targetWattsInput.value = Math.min(2000, current + 5);
});



manualStartButton.addEventListener("click", startManualERG);

manualStopButton.addEventListener("click", stopManualERG);

pauseButton.addEventListener("click", pauseStructuredWorkout);

resumeButton.addEventListener("click", resumeStructuredWorkout);

stopButton.addEventListener("click", stopStructuredWorkout);

addIntervalButton.addEventListener("click", () => {
    createIntervalRow();
});

intervalList.addEventListener(
    "input",
    handleIntervalListChange
);

intervalList.addEventListener(
    "click",
    handleIntervalListClick
);

saveWorkoutButton.addEventListener("click", saveWorkout);

savedWorkoutList.addEventListener(
    "click",
    handleSavedWorkoutClick
);


// ============================================================
// 16A. NEW: FTP, POWER ZONES, WORKOUT LIBRARY, RAMPS, FREE EFFORT
//      AND FTP / VO2 MAX TESTS
// Everything in this block is additive. It uses the existing
// trainer, recording and workout player functions as they are.
// ============================================================

const FTP_STORAGE_KEY = "scruncyFtp";
const VO2_POWER_STORAGE_KEY = "scruncyVo2Power";

let currentFtp = 200;
let libraryFilter = "All";
let librarySearchText = "";
let testResultOverlay = null;
let testResultKeyHandler = null;
let currentView = "ride";
const FAVOURITES_STORAGE_KEY = "scruncyFavouriteWorkouts";

let favouriteWorkoutIds = new Set(
    JSON.parse(localStorage.getItem(FAVOURITES_STORAGE_KEY) || "[]")
);

function saveFavourites() {
    localStorage.setItem(
        FAVOURITES_STORAGE_KEY,
        JSON.stringify([...favouriteWorkoutIds])
    );
}

function getFavouriteKey(entry) {
    return `${entry.source}:${entry.id}`;
}

// Ramp intervals: the trainer target is refreshed every few seconds.
let rampTrackedIndex = -1;
let rampLastSentAt = 0;
let rampLastWatts = null;

const viewElements = document.querySelectorAll("[data-view]");
const navTabs = document.querySelectorAll("[data-nav]");
const ftpInput = document.getElementById("ftpInput");

const workoutDescriptionInput = document.getElementById("workoutDescription");
const builderProfile = document.getElementById("builderProfile");
const builderProfileNote = document.getElementById("builderProfileNote");
const workoutAvgPowerDisplay = document.getElementById("workoutAvgPower");
const workoutTssDisplay = document.getElementById("workoutTss");
const addRampButton = document.getElementById("addRampButton");
const addFreeEffortButton = document.getElementById("addFreeEffortButton");
const addSetButton = document.getElementById("addSetButton");

const libraryFilterBar = document.getElementById("libraryFilters");
const librarySearchInput = document.getElementById("librarySearch");
const workoutLibraryGrid = document.getElementById("workoutLibraryGrid");
const libraryFtpLabel = document.getElementById("libraryFtpLabel");

const targetMinusButton = document.getElementById("targetMinusButton");
const targetPlusButton = document.getElementById("targetPlusButton");
const liveTargetDisplay = document.getElementById("liveTargetDisplay");

const LIBRARY_CATEGORIES = [
    "All", "Favourites", "Recovery", "Endurance", "Tempo",
    "Threshold", "VO2 Max", "Tests", "My workouts"
];

const POWER_ZONES = [
    { id: 1, name: "Recovery",  cls: "z1", from: 0,    to: 0.55 },
    { id: 2, name: "Endurance", cls: "z2", from: 0.56, to: 0.75 },
    { id: 3, name: "Tempo",     cls: "z3", from: 0.76, to: 0.90 },
    { id: 4, name: "Threshold", cls: "z4", from: 0.91, to: 1.05 },
    { id: 5, name: "VO2 Max",   cls: "z5", from: 1.06, to: 1.20 },
    { id: 6, name: "Anaerobic", cls: "z6", from: 1.21, to: 1.50 }
];


// ------------------------------------------------------------
// FTP
// ------------------------------------------------------------

function loadFtp() {
    try {
        const stored = Number(localStorage.getItem(FTP_STORAGE_KEY));
        if (Number.isFinite(stored) && stored >= 50 && stored <= 600) {
            currentFtp = Math.round(stored);
        }
    } catch (error) {
        console.warn("Could not read FTP:", error);
    }
    if (ftpInput) ftpInput.value = currentFtp;
    if (libraryFtpLabel) libraryFtpLabel.textContent = currentFtp;
}

function getFtp() {
    return currentFtp;
}

function setFtp(watts) {
    const value = Math.round(Number(watts));
    if (!Number.isFinite(value) || value < 50 || value > 600) {
        if (ftpInput) ftpInput.value = currentFtp;
        showError("FTP must be between 50 and 600 watts.");
        return false;
    }

    currentFtp = value;
    try {
        localStorage.setItem(FTP_STORAGE_KEY, String(value));
    } catch (error) {
        console.warn("Could not save FTP:", error);
    }

    if (ftpInput) ftpInput.value = value;
    if (libraryFtpLabel) libraryFtpLabel.textContent = value;

    renderWorkoutLibrary();
    updateBuilderExtras();
    return true;
}

function getPowerZoneRanges(ftp) {
    return POWER_ZONES.map(zone => ({
        ...zone,
        lowWatts: Math.round(ftp * zone.from),
        highWatts: Math.round(ftp * zone.to)
    }));
}

function zoneClassForFraction(fraction) {
    if (fraction <= 0.55) return "z1";
    if (fraction <= 0.75) return "z2";
    if (fraction <= 0.90) return "z3";
    if (fraction <= 1.05) return "z4";
    if (fraction <= 1.20) return "z5";
    return "z6";
}


// ------------------------------------------------------------
// INTERVAL HELPERS (steady, ramp and free-effort intervals)
// An interval is { durationSeconds, watts } and may also have
// endWatts (ramp), type: "free" (no target), name and role.
// ------------------------------------------------------------

function isRampInterval(interval) {
    return interval.type !== "free" &&
        Number.isFinite(interval.endWatts) &&
        interval.endWatts !== interval.watts;
}

function getIntervalWattsAt(interval, elapsedMs) {
    if (!isRampInterval(interval)) return interval.watts;

    const fraction = Math.min(1, Math.max(0,
        elapsedMs / (interval.durationSeconds * 1000)
    ));
    return Math.round(
        interval.watts + (interval.endWatts - interval.watts) * fraction
    );
}

function getIntervalAverageWatts(interval) {
    return isRampInterval(interval)
        ? (interval.watts + interval.endWatts) / 2
        : interval.watts;
}

function copyIntervalExtras(interval) {
    const extras = {};
    if (interval.name) extras.name = String(interval.name);
    if (interval.type === "free") extras.type = "free";
    if (interval.role) extras.role = String(interval.role);
    if (Number.isFinite(Number(interval.endWatts)) &&
        interval.endWatts !== null && interval.endWatts !== "") {
        extras.endWatts = Number(interval.endWatts);
    }
    return extras;
}

function estimateWorkoutStats(intervals, ftp = getFtp()) {
    const totalSeconds = intervals.reduce(
        (sum, interval) => sum + interval.durationSeconds, 0
    );
    if (totalSeconds === 0) {
        return { totalSeconds: 0, avgWatts: 0, tss: 0 };
    }

    const avgWatts = intervals.reduce(
        (sum, interval) =>
            sum + getIntervalAverageWatts(interval) * interval.durationSeconds,
        0
    ) / totalSeconds;

    // Simple estimate from average power (no normalised power).
    const tss = (totalSeconds / 3600) * Math.pow(avgWatts / ftp, 2) * 100;

    return {
        totalSeconds,
        avgWatts: Math.round(avgWatts),
        tss: Math.round(tss)
    };
}

// Draws the bar profile of a workout into a container element.

function renderWorkoutProfile(container, intervals, ftp = getFtp()) {
    if (!container) return;
    container.innerHTML = "";

    // Limit the number of bars on cards to prevent overflow.
    const MAX_PROFILE_BARS = container.closest(".library-card") ? 56 : 120;
    let profileIntervals = intervals;

    if (intervals.length > MAX_PROFILE_BARS) {
        const groupSize = Math.ceil(intervals.length / MAX_PROFILE_BARS);
        profileIntervals = [];

        for (let i = 0; i < intervals.length; i += groupSize) {
            const group = intervals.slice(i, i + groupSize);
            const durationSeconds = group.reduce(
                (sum, item) => sum + item.durationSeconds, 0
            );

            const weightedWatts = group.reduce(
                (sum, item) =>
                    sum + getIntervalAverageWatts(item) * item.durationSeconds,
                0
            );

            const averageWatts = durationSeconds
                ? weightedWatts / durationSeconds
                : 0;

            const peakWatts = Math.max(...group.map(item =>
                Math.max(
                    item.watts,
                    isRampInterval(item) ? item.endWatts : item.watts
                )
            ));

            profileIntervals.push({
                durationSeconds,
                watts: Math.round(averageWatts),
                profilePeakWatts: peakWatts,
                name: `${group.length} intervals`,
                type: group.some(item => item.type === "free")
                    ? "free"
                    : undefined
            });
        }
    }

    const scaleMax = ftp * 1.5;

    profileIntervals.forEach(interval => {
        const high = Math.max(
            interval.watts,
            interval.profilePeakWatts ||
                (isRampInterval(interval) ? interval.endWatts : interval.watts)
        );

        const average = getIntervalAverageWatts(interval);
        const bar = document.createElement("i");

        bar.className = zoneClassForFraction(average / ftp);
        bar.style.flex = `${Math.max(1, interval.durationSeconds)} 1 0`;
        bar.style.minWidth = "0";
        bar.style.height =
            Math.max(8, Math.min(100, (high / scaleMax) * 100)) + "%";

        if (isRampInterval(interval) && high > 0) {
            const low = Math.min(interval.watts, interval.endWatts);
            const cut = (1 - low / high) * 100;

            bar.style.clipPath = interval.endWatts > interval.watts
                ? `polygon(0 ${cut}%, 100% 0, 100% 100%, 0 100%)`
                : `polygon(0 0, 100% ${cut}%, 100% 100%, 0 100%)`;
        }

        if (interval.type === "free") bar.classList.add("free");

        bar.title = (interval.name ? interval.name + ": " : "") +
            formatShortTime(interval.durationSeconds) + " · " +
            (interval.type === "free"
                ? "free effort"
                : `${Math.round(average)} W`);

        container.appendChild(bar);
    });
}



// ------------------------------------------------------------
// WORKOUT LIBRARY (targets are % of FTP and scale with your FTP)
// m = minutes, p = % FTP, pe = % FTP at the end of a ramp,
// free = no target power, role = what a test measures.
// ------------------------------------------------------------

function repeatSet(times, on, off) {
    const out = [];
    for (let i = 0; i < times; i++) {
        out.push({ ...on });
        if (i < times - 1) out.push({ ...off });
    }
    return out;
}

const WORKOUT_LIBRARY = [
    {
        id: "over-unders", name: "Over-Unders 3×12", category: "Threshold",
        description: "Alternate just under and just over threshold to teach your legs to clear fatigue while riding hard.",
        intervals: [
            { m: 12, p: 50, pe: 65, name: "Warm-up" },
            ...[1, 2, 3].flatMap(n => [
                { m: 6, p: 90, name: "Under" },
                { m: 6, p: 105, name: "Over" },
                ...(n < 3 ? [{ m: 4, p: 50, name: "Recovery" }] : [])
            ]),
            { m: 10, p: 50, name: "Cool-down" }
        ]
    },
    {
        id: "easy-spin", name: "Easy Spin", category: "Recovery",
        description: "Flushes fatigue after hard days. Keep it truly easy so your next session is better.",
        intervals: [
            { m: 5, p: 45, name: "Warm-up" },
            { m: 20, p: 50, name: "Easy spin" },
            { m: 5, p: 45, name: "Cool-down" }
        ]
    },
    {
        id: "endurance-base", name: "Endurance Base", category: "Endurance",
        description: "Builds your aerobic engine and fat burning with steady, comfortable riding.",
        intervals: [
            { m: 8, p: 55, name: "Warm-up" },
            { m: 44, p: 65, name: "Endurance" },
            { m: 8, p: 55, name: "Cool-down" }
        ]
    },
    {
        id: "tempo-blocks", name: "Tempo Blocks 3×10", category: "Tempo",
        description: "Raises the power you can hold for long rides and races, without heavy fatigue.",
        intervals: [
            { m: 10, p: 60, name: "Warm-up" },
            ...repeatSet(3, { m: 10, p: 83, name: "Tempo" }, { m: 4, p: 55, name: "Recovery" }),
            { m: 12, p: 50, name: "Cool-down" }
        ]
    },
    {
        id: "sweet-spot", name: "Sweet Spot 2×20", category: "Threshold",
        description: "Big fitness gain for the time spent: long blocks just under threshold.",
        intervals: [
            { m: 15, p: 50, pe: 65, name: "Warm-up" },
            { m: 20, p: 90, name: "Sweet spot" },
            { m: 5, p: 50, name: "Recovery" },
            { m: 20, p: 90, name: "Sweet spot" },
            { m: 15, p: 50, name: "Cool-down" }
        ]
    },
    {
        id: "threshold-4x8", name: "Threshold 4×8", category: "Threshold",
        description: "Raises the power you can hold for about an hour, which is your FTP.",
        intervals: [
            { m: 12, p: 60, name: "Warm-up" },
            ...repeatSet(4, { m: 8, p: 100, name: "Threshold" }, { m: 4, p: 50, name: "Recovery" }),
            { m: 8, p: 50, name: "Cool-down" }
        ]
    },
    {
        id: "vo2-4x4", name: "VO2 Max 4×4", category: "VO2 Max",
        description: "Pushes your maximum aerobic capacity with short, hard intervals.",
        intervals: [
            { m: 12, p: 60, name: "Warm-up" },
            ...repeatSet(4, { m: 4, p: 115, name: "VO2 Max" }, { m: 4, p: 50, name: "Recovery" }),
            { m: 10, p: 45, name: "Cool-down" }
        ]
    },
    {
        id: "test-ftp20", name: "FTP Test 20 min", category: "Tests", test: "ftp20",
        description: "Finds your FTP. Ride 20 minutes as hard as you can pace evenly. FTP is about 95% of your average power.",
        intervals: [
            { m: 20, p: 60, name: "Warm-up" },
            { m: 5, p: 120, free: true, role: "opener", name: "5-minute effort" },
            { m: 10, p: 50, name: "Recovery" },
            { m: 20, p: 100, free: true, role: "main", name: "20-minute effort" },
            { m: 10, p: 45, name: "Cool-down" }
        ]
    },
    {
        id: "test-ramp", name: "Ramp Test", category: "Tests", test: "ramp",
        description: "The quick FTP test. Power rises steadily until you can't continue, then press Stop. FTP is about 75% of your best minute.",
        intervals: [
            { m: 5, p: 45, name: "Warm-up" },
            { m: 18, p: 50, pe: 152, role: "ramp", name: "Ramp" }
        ]
    },
    {
        id: "test-ftp8", name: "8-Minute Test", category: "Tests", test: "ftp8",
        description: "Two all-out 8-minute efforts. FTP is about 90% of your better average. Easier to pace than 20 minutes.",
        intervals: [
            { m: 15, p: 60, name: "Warm-up" },
            { m: 8, p: 105, free: true, role: "main", name: "8-minute effort 1" },
            { m: 10, p: 50, name: "Recovery" },
            { m: 8, p: 105, free: true, role: "main", name: "8-minute effort 2" },
            { m: 10, p: 45, name: "Cool-down" }
        ]
    },
    {
        id: "test-vo2", name: "VO2 Max Test", category: "Tests", test: "vo2",
        description: "One 5-minute maximal effort to estimate your top aerobic power and set targets for VO2 Max sessions.",
        intervals: [
            { m: 15, p: 60, name: "Warm-up" },
            { m: 5, p: 120, free: true, role: "main", name: "5-minute effort" },
            { m: 10, p: 45, name: "Cool-down" }
        ]
    },
    {
        id: "classic-2x20", name: "2x20 FTP Intervals", category: "Threshold",
        description: "A cycling training classic: two sustained 20-minute efforts near FTP.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            { m: 20, p: 95, name: "FTP interval 1" },
            { m: 8, p: 50, name: "Recovery" },
            { m: 20, p: 95, name: "FTP interval 2" },
            { m: 17, p: 45, name: "Cool-down" }
        ]
    },

    // 2. 3 x 15 FTP
    {
        id: "classic-3x15", name: "3x15 FTP Intervals", category: "Threshold",
        description: "Three long threshold efforts to build sustained power.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(3,
                { m: 15, p: 95, name: "Threshold" },
                { m: 5, p: 50, name: "Recovery" }
            ),
            { m: 10, p: 45, name: "Cool-down" }
        ]
    },

    // 3. 2 x 30 FTP
    {
        id: "classic-2x30", name: "2x30 FTP Intervals", category: "Threshold",
        description: "A demanding long-duration threshold workout.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            { m: 30, p: 92, name: "Threshold 1" },
            { m: 8, p: 50, name: "Recovery" },
            { m: 30, p: 92, name: "Threshold 2" },
            { m: 17, p: 45, name: "Cool-down" }
        ]
    },

    // 4. Sweet Spot Medium
    {
        id: "sst-medium-extended", name: "SST Medium Extended", category: "Threshold",
        description: "Three sweet spot blocks for aerobic fitness and FTP development.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(3,
                { m: 15, p: 90, name: "Sweet spot" },
                { m: 5, p: 50, name: "Recovery" }
            ),
            { m: 10, p: 45, name: "Cool-down" }
        ]
    },

    // 5. Sweet Spot Long
    {
        id: "sst-long", name: "SST Long", category: "Threshold",
        description: "Long sweet spot efforts with manageable recovery.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            { m: 25, p: 88, name: "Sweet spot 1" },
            { m: 8, p: 50, name: "Recovery" },
            { m: 25, p: 88, name: "Sweet spot 2" },
            { m: 17, p: 45, name: "Cool-down" }
        ]
    },

    // 6. Four by fifteen
    {
        id: "4x15-sweetspot", name: "4x15 Sweet Spot", category: "Threshold",
        description: "Four controlled sweet spot intervals for muscular endurance.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(4,
                { m: 15, p: 90, name: "Sweet spot" },
                { m: 4, p: 50, name: "Recovery" }
            ),
            { m: 11, p: 45, name: "Cool-down" }
        ]
    },

    // 7. Tempo endurance
    {
        id: "tempo-endurance", name: "Tempo Endurance", category: "Tempo",
        description: "Long tempo blocks to improve aerobic endurance.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            { m: 25, p: 80, name: "Tempo 1" },
            { m: 8, p: 55, name: "Recovery" },
            { m: 25, p: 80, name: "Tempo 2" },
            { m: 12, p: 50, name: "Cool-down" }
        ]
    },

    // 8. Norwegian threshold intervals
    {
        id: "norwegian-threshold", name: "Norwegian Threshold", category: "Threshold",
        description: "Controlled threshold intervals with repeatable efforts.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(4,
                { m: 10, p: 95, name: "Threshold" },
                { m: 5, p: 50, name: "Recovery" }
            ),
            { m: 15, p: 45, name: "Cool-down" }
        ]
    },

    // 9. Famous 40/20s
    {
        id: "famous-40-20", name: "Famous 40/20s", category: "VO2 Max",
        description: "Repeated 40-second hard efforts and 20-second recoveries.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(10,
                { m: 0.667, p: 120, name: "40 seconds hard" },
                { m: 0.333, p: 50, name: "20 seconds recovery" }
            ),
            { m: 5, p: 50, name: "Set recovery" },
            ...repeatSet(10,
                { m: 0.667, p: 120, name: "40 seconds hard" },
                { m: 0.333, p: 50, name: "20 seconds recovery" }
            ),
            { m: 5, p: 50, name: "Set recovery" },
            ...repeatSet(10,
                { m: 0.667, p: 120, name: "40 seconds hard" },
                { m: 0.333, p: 50, name: "20 seconds recovery" }
            ),
            { m: 15, p: 45, name: "Cool-down" }
        ]
    },

    // 10. Six by two VO2
    {
        id: "6x2-vo2", name: "6x2 VO2 Max", category: "VO2 Max",
        description: "Six high-intensity two-minute efforts.",
        intervals: [
            { m: 18, p: 55, name: "Warm-up" },
            ...repeatSet(6,
                { m: 2, p: 115, name: "VO2 effort" },
                { m: 4, p: 50, name: "Recovery" }
            ),
            { m: 11, p: 45, name: "Cool-down" }
        ]
    },

    // 11. The Gorby inspired
    {
        id: "gorby-extended", name: "Gorby Extended", category: "VO2 Max",
        description: "Five challenging five-minute VO2 Max intervals.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(5,
                { m: 5, p: 110, name: "VO2 effort" },
                { m: 5, p: 50, name: "Recovery" }
            ),
            { m: 15, p: 45, name: "Cool-down" }
        ]
    },

    // 12. Over and unders
    {
        id: "over-under-classic", name: "Classic Over-Unders", category: "Threshold",
        description: "Alternate below and above FTP to develop threshold resilience.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(3,
                { m: 6, p: 95, name: "Under" },
                { m: 6, p: 105, name: "Over" }
            ),
            { m: 5, p: 50, name: "Recovery" },
            { m: 15, p: 45, name: "Cool-down" }
        ]
    },

    // 13. Four by ten threshold
    {
        id: "4x10-threshold", name: "4x10 Threshold", category: "Threshold",
        description: "Four ten-minute threshold intervals.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(4,
                { m: 10, p: 100, name: "Threshold" },
                { m: 5, p: 50, name: "Recovery" }
            ),
            { m: 15, p: 45, name: "Cool-down" }
        ]
    },

    // 14. Three by twenty sweet spot
    {
        id: "3x20-sweetspot", name: "3x20 Sweet Spot", category: "Threshold",
        description: "Three long sweet spot efforts for endurance and FTP.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(3,
                { m: 20, p: 88, name: "Sweet spot" },
                { m: 5, p: 50, name: "Recovery" }
            ),
            { m: 10, p: 45, name: "Cool-down" }
        ]
    },

    // 15. Two by twenty-five
    {
        id: "2x25-threshold", name: "2x25 Threshold", category: "Threshold",
        description: "Long sustained efforts close to FTP.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            { m: 25, p: 95, name: "Threshold 1" },
            { m: 8, p: 50, name: "Recovery" },
            { m: 25, p: 95, name: "Threshold 2" },
            { m: 17, p: 45, name: "Cool-down" }
        ]
    },

    // 16. Reinstein inspired
    {
        id: "reinstein-style", name: "Reinstein Over-Unders", category: "Threshold",
        description: "Repeated two-minute under-threshold and one-minute over-threshold efforts.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(3,
                { m: 8, p: 95, name: "Under-over block" },
                { m: 5, p: 50, name: "Recovery" }
            ),
            { m: 15, p: 45, name: "Cool-down" }
        ]
    },

    // 17. Long endurance
    {
        id: "endurance-90", name: "90 Minute Endurance", category: "Endurance",
        description: "Steady aerobic endurance riding.",
        intervals: [
            { m: 10, p: 55, name: "Warm-up" },
            { m: 70, p: 65, name: "Endurance" },
            { m: 10, p: 50, name: "Cool-down" }
        ]
    },

    // 18. Pettit inspired
    {
        id: "pettit-style", name: "Pettit Style Endurance", category: "Endurance",
        description: "An easy aerobic session with a few controlled cadence changes.",
        intervals: [
            { m: 10, p: 55, name: "Warm-up" },
            { m: 15, p: 65, name: "Endurance" },
            { m: 5, p: 70, name: "High cadence" },
            { m: 15, p: 65, name: "Endurance" },
            { m: 5, p: 70, name: "High cadence" },
            { m: 10, p: 65, name: "Endurance" },
            { m: 10, p: 50, name: "Cool-down" }
        ]
    },

    // 19. Baxter inspired
    {
        id: "baxter-style", name: "Baxter Endurance", category: "Endurance",
        description: "Variable aerobic riding with small changes in intensity.",
        intervals: [
            { m: 10, p: 55, name: "Warm-up" },
            ...repeatSet(3,
                { m: 15, p: 70, name: "Endurance block" },
                { m: 5, p: 60, name: "Easy endurance" }
            ),
            { m: 10, p: 50, name: "Cool-down" }
        ]
    },

    // 20. Endurance with cadence
    {
        id: "cadence-endurance", name: "Cadence Endurance", category: "Endurance",
        description: "Aerobic endurance with alternating cadence-focused blocks.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            { m: 15, p: 65, name: "Normal cadence" },
            { m: 10, p: 65, name: "High cadence" },
            { m: 15, p: 65, name: "Normal cadence" },
            { m: 10, p: 65, name: "Low cadence" },
            { m: 15, p: 65, name: "Normal cadence" },
            { m: 10, p: 50, name: "Cool-down" }
        ]
    },

    // 21. Strength endurance
    {
        id: "strength-endurance-90", name: "Strength Endurance", category: "Tempo",
        description: "Controlled low-cadence muscular endurance intervals.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(4,
                { m: 10, p: 85, name: "Low cadence tempo" },
                { m: 5, p: 55, name: "Recovery" }
            ),
            { m: 15, p: 45, name: "Cool-down" }
        ]
    },

    // 22. Tempo with surges
    {
        id: "tempo-surges", name: "Tempo with Surges", category: "Tempo",
        description: "Tempo riding interrupted by short harder efforts.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(5,
                { m: 8, p: 80, name: "Tempo" },
                { m: 2, p: 105, name: "Surge" }
            ),
            { m: 15, p: 45, name: "Cool-down" }
        ]
    },

    // 23. Race simulation
    {
        id: "race-simulation", name: "Race Simulation", category: "Endurance",
        description: "A varied session combining endurance, tempo and threshold surges.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            { m: 20, p: 75, name: "Steady race pace" },
            { m: 3, p: 110, name: "Attack" },
            { m: 12, p: 70, name: "Settle in" },
            { m: 3, p: 115, name: "Attack" },
            { m: 15, p: 80, name: "Tempo chase" },
            { m: 5, p: 120, name: "Final push" },
            { m: 12, p: 45, name: "Cool-down" }
        ]
    },

    // 24. Climbing repeats
    {
        id: "climbing-repeats", name: "Climbing Repeats", category: "Tempo",
        description: "Sustained climbing efforts at sweet spot and threshold intensity.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(3,
                { m: 12, p: 95, name: "Climb" },
                { m: 6, p: 50, name: "Descent recovery" }
            ),
            { m: 15, p: 45, name: "Cool-down" }
        ]
    },

    // 25. Sprint endurance
    {
        id: "sprint-endurance", name: "Sprint Endurance", category: "VO2 Max",
        description: "Short sprint efforts inside a longer aerobic workout.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(6,
                { m: 1, p: 150, name: "Sprint" },
                { m: 6, p: 60, name: "Recovery" }
            ),
            { m: 15, p: 50, name: "Endurance" },
            { m: 10, p: 45, name: "Cool-down" }
        ]
    },

    // 26. Anaerobic capacity
    {
        id: "anaerobic-capacity-long", name: "Anaerobic Capacity", category: "VO2 Max",
        description: "Repeated high-power efforts with generous recovery.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(8,
                { m: 1, p: 140, name: "Hard effort" },
                { m: 4, p: 50, name: "Recovery" }
            ),
            { m: 15, p: 45, name: "Cool-down" }
        ]
    },

    // 27. Thirty fifteen intervals
    {
        id: "30-15-intervals", name: "30/15 Intervals", category: "VO2 Max",
        description: "Short repeated efforts designed to accumulate high-intensity time.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(16,
                { m: 0.5, p: 125, name: "30 seconds hard" },
                { m: 0.25, p: 50, name: "15 seconds recovery" }
            ),
            { m: 5, p: 50, name: "Set recovery" },
            ...repeatSet(16,
                { m: 0.5, p: 125, name: "30 seconds hard" },
                { m: 0.25, p: 50, name: "15 seconds recovery" }
            ),
            { m: 5, p: 50, name: "Set recovery" },
            ...repeatSet(16,
                { m: 0.5, p: 125, name: "30 seconds hard" },
                { m: 0.25, p: 50, name: "15 seconds recovery" }
            ),
            { m: 15, p: 45, name: "Cool-down" }
        ]
    },

    // 28. Threshold progression
    {
        id: "threshold-progression", name: "Threshold Progression", category: "Threshold",
        description: "Progressively longer threshold work to build sustained power.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            { m: 10, p: 90, name: "Threshold build 1" },
            { m: 5, p: 50, name: "Recovery" },
            { m: 15, p: 95, name: "Threshold build 2" },
            { m: 5, p: 50, name: "Recovery" },
            { m: 20, p: 98, name: "Threshold build 3" },
            { m: 15, p: 45, name: "Cool-down" }
        ]
    },

    // 29. Paris-Roubaix inspired
    {
        id: "roubaix-inspired", name: "Paris-Roubaix Endurance", category: "VO2 Max",
        description: "A race-style session with endurance, tempo and repeated cobbled-sector efforts.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            { m: 15, p: 75, name: "Endurance" },
            { m: 5, p: 105, name: "Hard sector" },
            { m: 10, p: 65, name: "Recovery" },
            { m: 5, p: 110, name: "Hard sector" },
            { m: 10, p: 70, name: "Endurance" },
            { m: 5, p: 115, name: "Hard sector" },
            { m: 10, p: 75, name: "Tempo" },
            { m: 5, p: 120, name: "Final effort" },
            { m: 10, p: 45, name: "Cool-down" }
        ]
    },

    // 30. Owl-inspired threshold workout
    {
        id: "owl-threshold", name: "Owl Threshold", category: "Threshold",
        description: "Threshold intervals with hard starts to practise settling into sustained efforts.",
        intervals: [
            { m: 15, p: 55, name: "Warm-up" },
            ...repeatSet(5,
                { m: 0.5, p: 140, name: "Hard start" },
                { m: 8.5, p: 95, name: "Threshold" }
            ),
            { m: 5, p: 50, name: "Recovery" },
            { m: 15, p: 45, name: "Cool-down" }
        ]
    }
];

const TEST_RESULT_LABELS = {
    ftp20: "FTP", ramp: "FTP", ftp8: "FTP", vo2: "5-min power"
};

function buildLibraryWorkout(definition, ftp = getFtp()) {
    return {
        id: definition.id,
        name: definition.name,
        description: definition.description,
        category: definition.category,
        test: definition.test || null,
        intervals: definition.intervals.map(step => {
            const interval = {
                durationSeconds: Math.round(step.m * 60),
                watts: Math.round(ftp * step.p / 100),
                name: step.name
            };
            if (Number.isFinite(step.pe)) {
                interval.endWatts = Math.round(ftp * step.pe / 100);
            }
            if (step.free) interval.type = "free";
            if (step.role) interval.role = step.role;
            return interval;
        })
    };
}

function getLibraryEntries() {
    const ftp = getFtp();
    const entries = WORKOUT_LIBRARY.map(definition => ({
        source: "library",
        id: definition.id,
        category: definition.category,
        featured: Boolean(definition.featured),
        workout: buildLibraryWorkout(definition, ftp)
    }));

    savedWorkouts.forEach(workout => {
        entries.push({
            source: "saved",
            id: workout.id,
            category: "My workouts",
            featured: false,
            workout
        });
    });

    return entries;
}

function createLibraryCard(entry) {
    const workout = entry.workout;
    const isTest = Boolean(workout.test);
    const stats = estimateWorkoutStats(workout.intervals);
    const minutes = Math.round(stats.totalSeconds / 60);

    const card = document.createElement("article");
    card.className = "library-card" + (entry.featured ? " featured" : "");

    const head = document.createElement("div");
    head.className = "library-card-head";
    const title = document.createElement("h3");
    title.textContent = workout.name;
    const tag = document.createElement("span");
    tag.className = "library-tag tag-" +
        (entry.source === "saved" ? "custom" : entry.category.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
    tag.textContent = entry.source === "saved" ? "Custom" : (isTest ? "Test" : entry.category);
    const favourite = document.createElement("button");
    favourite.type = "button";
    favourite.className = "favourite-button";

    const favouriteKey = getFavouriteKey(entry);
    const isFavourite = favouriteWorkoutIds.has(favouriteKey);

    favourite.textContent = isFavourite ? "★" : "☆";
    favourite.classList.toggle("is-favourite", isFavourite);
    favourite.dataset.favouriteKey = favouriteKey;
    favourite.setAttribute("aria-label",
        isFavourite ? "Remove from favourites" : "Add to favourites"
    );
    favourite.setAttribute("aria-pressed", String(isFavourite));

    const categoryGroup = document.createElement("div");
    categoryGroup.className = "library-card-category";
    categoryGroup.append(tag, favourite);

    head.append(title, categoryGroup);

    const profile = document.createElement("div");
    profile.className = "profile-bars";
    renderWorkoutProfile(profile, workout.intervals);

    const description = document.createElement("p");
    description.className = "library-description";
    description.textContent = workout.description ||
        "Custom workout. Add a purpose in the builder to see it here.";

    const meta = document.createElement("div");
    meta.className = "library-meta";
    const addMeta = (value, label) => {
        const span = document.createElement("span");
        const strong = document.createElement("b");
        strong.textContent = value;
        span.append(strong, " " + label);
        meta.appendChild(span);
    };
    addMeta(minutes, "min");
    if (isTest) {
        addMeta(TEST_RESULT_LABELS[workout.test], "result");
        const efforts = workout.intervals.filter(i => i.role).length;
        addMeta(efforts, efforts === 1 ? "max effort" : "max efforts");
    } else {
        addMeta(stats.avgWatts, "W avg");
        addMeta(stats.tss, "est. TSS");
    }

    const actions = document.createElement("div");
    actions.className = "library-actions";
    const start = document.createElement("button");
    start.type = "button";
    start.className = "start-button";
    start.textContent = isTest ? "Start test" : "Start workout";
    start.dataset.libAction = "start";
    start.dataset.libSource = entry.source;
    start.dataset.libId = entry.id;
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "set-button";
    edit.textContent = "Edit in builder";
    edit.dataset.libAction = "edit";
    edit.dataset.libSource = entry.source;
    edit.dataset.libId = entry.id;
    actions.append(start, edit);

    card.append(head, profile, description, meta, actions);
    return card;
}

function renderLibraryFilters() {
    if (!libraryFilterBar) return;
    libraryFilterBar.innerHTML = "";

    LIBRARY_CATEGORIES.forEach(category => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "library-chip" + (category === libraryFilter ? " active" : "");
        chip.textContent = category;
        chip.dataset.category = category;
        chip.setAttribute("aria-pressed", category === libraryFilter ? "true" : "false");
        libraryFilterBar.appendChild(chip);
    });
}

function renderWorkoutLibrary() {
    if (!workoutLibraryGrid) return;

    renderLibraryFilters();
    workoutLibraryGrid.innerHTML = "";

    const search = librarySearchText.trim().toLowerCase();
    const entries = getLibraryEntries().filter(entry => {
        const categoryMatch =
            libraryFilter === "All" ||
            (libraryFilter === "Favourites"
                ? favouriteWorkoutIds.has(getFavouriteKey(entry))
                : entry.category === libraryFilter);
        const searchMatch = !search ||
            entry.workout.name.toLowerCase().includes(search) ||
            (entry.workout.description || "").toLowerCase().includes(search);
        return categoryMatch && searchMatch;
    });

    if (entries.length === 0) {
        const empty = document.createElement("p");
        empty.className = "card-description";
        empty.textContent = libraryFilter === "Favourites"
            ? "No favourites yet. Click a star on a workout to add it here."
            : libraryFilter === "My workouts"
                ? "No saved workouts yet. Create one in the Builder."
                : "No workouts match. Try another category or search.";
        workoutLibraryGrid.appendChild(empty);
        return;
    }

    const showFeatured = libraryFilter === "All" && !search;
    entries.forEach(entry => {
        if (!showFeatured) entry = { ...entry, featured: false };
        workoutLibraryGrid.appendChild(createLibraryCard(entry));
    });
}

function findLibraryEntry(source, id) {
    return getLibraryEntries().find(
        entry => entry.source === source && entry.id === id
    );
}

function handleLibraryClick(event) {
    const favouriteButton = event.target.closest("[data-favourite-key]");

    if (favouriteButton) {
        const key = favouriteButton.dataset.favouriteKey;

        if (favouriteWorkoutIds.has(key)) {
            favouriteWorkoutIds.delete(key);
        } else {
            favouriteWorkoutIds.add(key);
        }

        saveFavourites();
        renderWorkoutLibrary();
        return;
    }
    const chip = event.target.closest("[data-category]");
    if (chip) {
        libraryFilter = chip.dataset.category;
        renderWorkoutLibrary();
        return;
    }

    const button = event.target.closest("[data-lib-action]");
    if (!button) return;

    const entry = findLibraryEntry(button.dataset.libSource, button.dataset.libId);
    if (!entry) return;

    if (button.dataset.libAction === "start") {
        showView("ride");
        startStructuredWorkout(entry.workout);
    }

    if (button.dataset.libAction === "edit") {
        showView("builder");
        loadWorkoutIntoBuilder(entry.workout);
    }
}


// ------------------------------------------------------------
// VIEWS (Ride / Workouts / Builder)
// ------------------------------------------------------------

function showView(view) {
    currentView = view;
    viewElements.forEach(element => {
        element.classList.toggle("view-hidden", element.dataset.view !== view);
    });

    navTabs.forEach(tab => {
        const active = tab.dataset.nav === view;
        tab.classList.toggle("active", active);
        if (active) {
            tab.setAttribute("aria-current", "page");
        } else {
            tab.removeAttribute("aria-current");
        }
    });

    if (view === "workouts") renderWorkoutLibrary();
    if (view === "builder") updateBuilderExtras();
    renderLiveRide();
    window.scrollTo({ top: 0 });
}


// ------------------------------------------------------------
// BUILDER ADDITIONS: ramp, free effort, repeat sets, profile
// ------------------------------------------------------------

function setLabelText(label, text) {
    for (const node of label.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) {
            if (node.textContent.trim() !== text) {
                node.textContent = "\n                " + text + "\n                ";
            }
            return;
        }
    }
}

function syncIntervalRowType(row) {
    const type = row.querySelector(".interval-type").value;
    const wattsInput = row.querySelector(".interval-watts");
    const endLabel = row.querySelector(".interval-end-label");
    const endInput = row.querySelector(".interval-end-watts");
    const wattsLabel = wattsInput.closest("label");

    endLabel.classList.toggle("view-hidden", type !== "ramp");
    wattsInput.disabled = type === "free";

    if (type === "ramp") {
        setLabelText(wattsLabel, "START POWER (W)");
        if (!endInput.value) {
            endInput.value = Math.min(2000, (Number(wattsInput.value) || 0) + 30);
        }
    } else if (type === "free") {
        setLabelText(wattsLabel, "REFERENCE POWER (W)");
    } else {
        setLabelText(wattsLabel, "TARGET POWER (W)");
    }
}

function enhanceIntervalRow(row, extra = {}) {
    const type = extra.type === "free"
        ? "free"
        : (Number.isFinite(Number(extra.endWatts)) &&
           extra.endWatts !== null && extra.endWatts !== undefined &&
           extra.endWatts !== ""
            ? "ramp" : "steady");

    const block = document.createElement("div");
    block.className = "interval-extra";
    block.innerHTML = `
        <label>
            TYPE
            <select class="interval-type">
                <option value="steady">Steady power</option>
                <option value="ramp">Ramp (rising or falling)</option>
                <option value="free">Free effort (no target)</option>
            </select>
        </label>
        <label class="interval-end-label view-hidden">
            END POWER (W)
            <input type="number" class="interval-end-watts"
                   min="0" max="2000" step="1">
        </label>
    `;
    row.appendChild(block);

    row.querySelector(".interval-type").value = type;
    if (type === "ramp") {
        row.querySelector(".interval-end-watts").value = Math.round(extra.endWatts);
    }
    syncIntervalRowType(row);
}

function addRepeatSetFromInputs() {
    const read = id => Number(document.getElementById(id).value);
    const repeats = Math.round(read("setRepeats"));
    const onMin = read("setOnMinutes");
    const onWatts = Math.round(read("setOnWatts"));
    const offMin = read("setOffMinutes");
    const offWatts = Math.round(read("setOffWatts"));

    if (![repeats, onMin, onWatts, offMin, offWatts].every(Number.isFinite) ||
        repeats < 1 || repeats > 50 || onMin <= 0 || offMin < 0 ||
        onMin > 240 || offMin > 240 ||
        onWatts < 0 || onWatts > 2000 || offWatts < 0 || offWatts > 2000) {
        showError("Please enter valid values for the repeat set.");
        return;
    }

    for (let i = 0; i < repeats; i++) {
        createIntervalRow(onMin, onWatts);
        if (i < repeats - 1 && offMin > 0) createIntervalRow(offMin, offWatts);
    }
}

function updateBuilderExtras() {
    if (!builderProfile) return;

    const intervals = getBuilderIntervals();
    const stats = estimateWorkoutStats(intervals);

    renderWorkoutProfile(builderProfile, intervals);

    if (workoutAvgPowerDisplay) {
        workoutAvgPowerDisplay.textContent =
            intervals.length ? stats.avgWatts + " W" : "-- W";
    }
    if (workoutTssDisplay) {
        workoutTssDisplay.textContent = intervals.length ? String(stats.tss) : "--";
    }
    if (builderProfileNote) {
        builderProfileNote.textContent =
            "Bars are coloured by intensity. The dashed line is your FTP (" +
            getFtp() + " W). Estimated TSS uses average power.";
    }
}


// ------------------------------------------------------------
// WORKOUT PLAYER ADDITIONS: ramps, free effort, +/- target
// ------------------------------------------------------------

async function startTrainerForInterval(interval, elapsedMs = 0) {
    if (interval.type === "free") {
        await startTrainer();
        await switchToFreeRide({ start: false });
        return;
    }
    await setTrainerPower(getIntervalWattsAt(interval, elapsedMs));
    await startTrainer();
}

async function applyIntervalTarget(interval, elapsedMs = 0) {
    if (interval.type === "free") {
        await switchToFreeRide({ start: false });
        return;
    }
    await setTrainerPower(getIntervalWattsAt(interval, elapsedMs));
}

function getCurrentIntervalElapsedMs() {
    if (!activeStructuredWorkout) return 0;
    const interval = activeStructuredWorkout.intervals[structuredIntervalIndex];
    if (!interval) return 0;

    let remaining = structuredIntervalRemainingMs;
    if (structuredWorkoutRunning && structuredIntervalStartedAt !== null) {
        remaining -= Date.now() - structuredIntervalStartedAt;
    }
    return Math.max(0, interval.durationSeconds * 1000 - remaining);
}

function syncTargetAdjustControls() {
    const interval = activeStructuredWorkout
        ? activeStructuredWorkout.intervals[structuredIntervalIndex]
        : null;
    const gearing = isGearShiftingInFreeInterval(interval);
    const adjustable = (Boolean(interval) && interval.type !== "free") || gearing;

    if (targetMinusButton) {
        targetMinusButton.disabled = !adjustable;
        setText(targetMinusButton, gearing ? "Easier gear" : "−5 W");
        targetMinusButton.setAttribute("aria-label",
            gearing ? "Shift to an easier gear" : "Lower target by 5 watts");
    }
    if (targetPlusButton) {
        targetPlusButton.disabled = !adjustable;
        setText(targetPlusButton, gearing ? "Harder gear" : "+5 W");
        targetPlusButton.setAttribute("aria-label",
            gearing ? "Shift to a harder gear" : "Raise target by 5 watts");
    }

    if (liveTargetDisplay) {
        if (!interval) {
            liveTargetDisplay.textContent = "--";
        } else if (interval.type === "free") {
            liveTargetDisplay.textContent = usesVirtualGears()
                ? "Free effort · gear " + (freeRide.gearIndex + 1)
                : "Free effort";
        } else {
            liveTargetDisplay.textContent =
                getIntervalWattsAt(interval, getCurrentIntervalElapsedMs()) + " W";
        }
    }
}

// Called every timer tick while a workout runs.
function updateLiveTargetAndRamp() {
    if (!activeStructuredWorkout || !structuredWorkoutRunning ||
        advancingInterval) {
        return;
    }

    const interval = activeStructuredWorkout.intervals[structuredIntervalIndex];
    if (!interval) return;

    if (rampTrackedIndex !== structuredIntervalIndex) {
        rampTrackedIndex = structuredIntervalIndex;
        rampLastWatts = null;
        rampLastSentAt = 0;
    }

    if (!isRampInterval(interval)) return;

    const now = Date.now();
    if (now - rampLastSentAt < 3000 || pendingControlResolve) return;

    const target = getIntervalWattsAt(interval, getCurrentIntervalElapsedMs());
    if (rampLastWatts !== null && Math.abs(target - rampLastWatts) < 1) return;

    rampLastSentAt = now;
    rampLastWatts = target;
    setTrainerPower(target).catch(error => {
        console.warn("Ramp target update failed:", error);
    });
}

async function adjustCurrentTarget(delta) {
    if (!activeStructuredWorkout) return;

    const interval = activeStructuredWorkout.intervals[structuredIntervalIndex];

    // In a free effort with a cog, +/- shifts virtual gears instead.
    if (isGearShiftingInFreeInterval(interval)) {
        shiftVirtualGear(delta > 0 ? 1 : -1);
        return;
    }

    if (!interval || interval.type === "free") return;

    const clamp = value => Math.max(0, Math.min(2000, Math.round(value)));
    interval.watts = clamp(interval.watts + delta);
    if (isRampInterval(interval)) {
        interval.endWatts = clamp(interval.endWatts + delta);
    }

    rampLastWatts = null;
    renderStructuredWorkout();
    syncTargetAdjustControls();

    if (!structuredWorkoutRunning) return;

    try {
        await setTrainerPower(
            getIntervalWattsAt(interval, getCurrentIntervalElapsedMs())
        );
    } catch (error) {
        showError("Could not update trainer power: " + error.message);
    }
}


// ------------------------------------------------------------
// FTP / VO2 MAX TEST RESULTS
// ------------------------------------------------------------

function averageOf(values) {
    const finite = values.filter(Number.isFinite);
    return finite.length
        ? finite.reduce((sum, value) => sum + value, 0) / finite.length
        : null;
}

function bestRollingAverage(values, windowSize) {
    if (values.length < windowSize) return null;
    let sum = 0;
    let best = 0;
    for (let i = 0; i < values.length; i++) {
        sum += values[i];
        if (i >= windowSize) sum -= values[i - windowSize];
        if (i >= windowSize - 1) best = Math.max(best, sum / windowSize);
    }
    return best;
}

function summariseTestLaps(workout, recording, role) {
    return (recording.laps || [])
        .filter(lap => {
            const interval = workout.intervals[lap.intervalIndex];
            return interval && interval.role === role;
        })
        .map(lap => {
            const interval = workout.intervals[lap.intervalIndex];
            const powers = lap.samples.map(sample => sample.power);
            return {
                interval,
                powers: powers.map(power => Number.isFinite(power) ? power : 0),
                count: powers.filter(Number.isFinite).length,
                planned: interval.durationSeconds,
                avg: averageOf(powers),
                heartRate: averageOf(lap.samples.map(sample => sample.heartRate)),
                cadence: averageOf(lap.samples.map(sample => sample.cadence))
            };
        });
}

function describePacing(powers) {
    const span = Math.min(300, Math.floor(powers.length / 3));
    if (span < 30) return null;
    const first = averageOf(powers.slice(0, span));
    const last = averageOf(powers.slice(-span));
    if (!first) return null;

    const change = (last - first) / first;
    const percent = Math.round(Math.abs(change) * 100);
    const minutes = Math.round(span / 60);

    if (Math.abs(change) <= 0.05) {
        return "Even: last " + minutes + " min within " + percent +
            "% of the first " + minutes;
    }
    return change < 0
        ? "You faded: last " + minutes + " min were " + percent + "% lower"
        : "Strong finish: last " + minutes + " min were " + percent + "% higher";
}

function describeDataQuality(summary) {
    const missing = summary.planned - summary.count;
    return missing <= Math.ceil(summary.planned * 0.02)
        ? "Complete: no gaps in the effort"
        : missing + " s of data missing in the effort";
}

function analyseTest(workout, recording, stopped) {
    const ftp = getFtp();
    const result = {
        type: workout.test,
        title: workout.name,
        ok: false,
        message: "",
        ftp,
        newFtp: null,
        vo2Power: null,
        headlineLabel: "",
        headline: "",
        formula: "",
        tiles: [],
        quality: []
    };
    const watts = value => Math.round(value) + " W";
    const bpm = value => value ? Math.round(value) + " bpm" : "--";
    const rpm = value => value ? Math.round(value) + " rpm" : "--";

    if (workout.test === "ftp20") {
        const main = summariseTestLaps(workout, recording, "main")[0];
        if (!main || main.count < main.planned * 0.9) {
            result.message = "The 20-minute effort wasn't completed, so there is no result. Retest when you can ride the full 20 minutes.";
            return result;
        }
        const opener = summariseTestLaps(workout, recording, "opener")[0];
        result.ok = true;
        result.newFtp = Math.round(main.avg * 0.95);
        result.headlineLabel = "NEW FTP (ESTIMATE)";
        result.formula = "Your 20-minute average power was " + watts(main.avg) +
            ". FTP is estimated as 95% of that: " + Math.round(main.avg) +
            " × 0.95 = " + result.newFtp + " W.";
        result.tiles = [
            ["20-min average", watts(main.avg)],
            ["5-min effort", opener && opener.avg ? watts(opener.avg) : "--"],
            ["Average HR", bpm(main.heartRate)],
            ["Average cadence", rpm(main.cadence)]
        ];
        result.quality = [
            ["Pacing", describePacing(main.powers) || "Not enough data"],
            ["Data", describeDataQuality(main)],
            ["Next test", "In 6–8 weeks"]
        ];
    } else if (workout.test === "ftp8") {
        const efforts = summariseTestLaps(workout, recording, "main")
            .filter(effort => effort.count >= effort.planned * 0.9);
        if (efforts.length === 0) {
            result.message = "No 8-minute effort was completed, so there is no result.";
            return result;
        }
        const best = Math.max(...efforts.map(effort => effort.avg));
        result.ok = true;
        result.newFtp = Math.round(best * 0.90);
        result.headlineLabel = "NEW FTP (ESTIMATE)";
        result.formula = "Your better 8-minute average was " + watts(best) +
            ". FTP is estimated as 90% of that: " + Math.round(best) +
            " × 0.90 = " + result.newFtp + " W.";
        result.tiles = [
            ["Effort 1", efforts[0] ? watts(efforts[0].avg) : "--"],
            ["Effort 2", efforts[1] ? watts(efforts[1].avg) : "--"],
            ["Average HR", bpm(averageOf(efforts.map(effort => effort.heartRate)))],
            ["Average cadence", rpm(averageOf(efforts.map(effort => effort.cadence)))]
        ];
        result.quality = [
            ["Consistency", efforts.length === 2
                ? "Efforts within " + Math.round(Math.abs(efforts[0].avg - efforts[1].avg) / best * 100) + "% of each other"
                : "Only one effort completed"],
            ["Data", describeDataQuality(efforts[0])],
            ["Next test", "In 6–8 weeks"]
        ];
    } else if (workout.test === "ramp") {
        const powers = summariseTestLaps(workout, recording, "ramp")
            .flatMap(part => part.powers);
        const bestMinute = bestRollingAverage(powers, 60);
        if (bestMinute === null) {
            result.message = "The ramp ran for less than a minute, so there is no result.";
            return result;
        }
        result.ok = true;
        result.newFtp = Math.round(bestMinute * 0.75);
        result.headlineLabel = "NEW FTP (ESTIMATE)";
        result.formula = "Your best minute was " + watts(bestMinute) +
            ". FTP is estimated as 75% of that: " + Math.round(bestMinute) +
            " × 0.75 = " + result.newFtp + " W.";
        result.tiles = [
            ["Best minute", watts(bestMinute)],
            ["Ramp length", Math.round(powers.length / 60) + " min"],
            ["Average power", watts(averageOf(powers))],
            ["Stopped early", stopped ? "Yes" : "No"]
        ];
        result.quality = [
            ["Effort", stopped
                ? "You stopped when you couldn't continue"
                : "You completed the whole ramp: your FTP may be higher than estimated"],
            ["Next test", "In 6–8 weeks"]
        ];
    } else if (workout.test === "vo2") {
        const main = summariseTestLaps(workout, recording, "main")[0];
        if (!main || main.count < main.planned * 0.9) {
            result.message = "The 5-minute effort wasn't completed, so there is no result.";
            return result;
        }
        result.ok = true;
        result.vo2Power = Math.round(main.avg);
        result.headlineLabel = "5-MINUTE POWER";
        result.formula = "Your 5-minute average power was " + watts(main.avg) +
            ", which is " + Math.round(main.avg / ftp * 100) +
            "% of your FTP (" + ftp + " W). Use it as a reference for VO2 Max intervals.";
        result.tiles = [
            ["5-min power", watts(main.avg)],
            ["% of FTP", Math.round(main.avg / ftp * 100) + "%"],
            ["Average HR", bpm(main.heartRate)],
            ["Average cadence", rpm(main.cadence)]
        ];
        result.quality = [
            ["Pacing", describePacing(main.powers) || "Not enough data"],
            ["Data", describeDataQuality(main)]
        ];
    }

    return result;
}

function showTestResultIfNeeded(workout, stopped) {
    if (!workout || !workout.test || !fitRecording) return;

    try {
        showTestResultPanel(analyseTest(workout, fitRecording, stopped));
    } catch (error) {
        console.error("Could not analyse the test:", error);
    }
}

function closeTestResultPanel() {
    if (testResultKeyHandler) {
        document.removeEventListener("keydown", testResultKeyHandler);
        testResultKeyHandler = null;
    }
    if (testResultOverlay) {
        testResultOverlay.remove();
        testResultOverlay = null;
    }
}

function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

function showTestResultPanel(result) {
    closeTestResultPanel();

    const overlay = makeElement("div", "test-overlay");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", result.title + " result");

    const panel = makeElement("div", "test-panel");
    panel.appendChild(makeElement("p", "eyebrow", "TEST COMPLETE"));
    panel.appendChild(makeElement("h2", "", result.title));

    const actions = makeElement("div", "test-actions");
    const status = makeElement("p", "test-status", "");
    const closeButton = makeElement("button", "set-button", "Close");
    closeButton.type = "button";
    closeButton.addEventListener("click", closeTestResultPanel);

    if (!result.ok) {
        panel.appendChild(makeElement("p", "test-message", result.message));
        actions.appendChild(closeButton);
        panel.appendChild(actions);
    } else {
        const hero = makeElement("div", "test-hero");
        const big = makeElement("div", "test-big");
        big.appendChild(makeElement("span", "test-big-label", result.headlineLabel));
        const value = result.newFtp !== null ? result.newFtp : result.vo2Power;
        big.appendChild(makeElement("div", "test-big-value", value + " W"));
        if (result.newFtp !== null) {
            const delta = result.newFtp - result.ftp;
            const percent = (delta / result.ftp * 100).toFixed(1);
            big.appendChild(makeElement(
                "div", "test-delta",
                (delta >= 0 ? "+" : "−") + Math.abs(delta) + " W (" +
                (delta >= 0 ? "+" : "−") + Math.abs(percent) + "%) vs current " +
                result.ftp + " W"
            ));
        }
        hero.appendChild(big);
        hero.appendChild(makeElement("p", "test-formula", result.formula));
        panel.appendChild(hero);

        if (result.newFtp !== null) {
            const update = makeElement("button", "start-button",
                "Update FTP to " + result.newFtp + " W");
            update.type = "button";
            update.addEventListener("click", () => {
                if (setFtp(result.newFtp)) {
                    status.textContent = "FTP updated to " + result.newFtp +
                        " W. Library workouts now use the new targets.";
                    update.disabled = true;
                    keep.disabled = true;
                }
            });
            const keep = makeElement("button", "set-button", "Keep " + result.ftp + " W");
            keep.type = "button";
            keep.addEventListener("click", closeTestResultPanel);
            actions.append(update, keep);
        } else {
            const save = makeElement("button", "start-button", "Save 5-minute power");
            save.type = "button";
            save.addEventListener("click", () => {
                try {
                    localStorage.setItem(VO2_POWER_STORAGE_KEY, String(result.vo2Power));
                } catch (error) {
                    console.warn("Could not save power:", error);
                }
                status.textContent = "Saved " + result.vo2Power + " W.";
                save.disabled = true;
            });
            actions.append(save, closeButton);
        }
        panel.append(actions, status);

        const tiles = makeElement("div", "test-tiles");
        result.tiles.forEach(([label, text]) => {
            const tile = makeElement("div", "test-tile");
            tile.append(makeElement("small", "", label.toUpperCase()), makeElement("strong", "", text));
            tiles.appendChild(tile);
        });
        panel.appendChild(tiles);

        const columns = makeElement("div", "test-columns");

        const zoneBox = makeElement("div", "test-box");
        zoneBox.appendChild(makeElement(
            "h3", "", result.newFtp !== null ? "Your new power zones" : "Your power zones"
        ));
        getPowerZoneRanges(result.newFtp !== null ? result.newFtp : result.ftp)
            .forEach((zone, index) => {
                const row = makeElement("div", "zone-row");
                const name = makeElement("span", "zone-name");
                name.append(makeElement("i", "zone-dot " + zone.cls), zone.id + " " + zone.name);
                const range = makeElement("b", "",
                    index === 0 ? "≤" + zone.highWatts + " W"
                                : zone.lowWatts + "–" + zone.highWatts + " W");
                row.append(name, range);
                zoneBox.appendChild(row);
            });
        columns.appendChild(zoneBox);

        const qualityBox = makeElement("div", "test-box");
        qualityBox.appendChild(makeElement("h3", "", "Quality check"));
        result.quality.forEach(([label, text]) => {
            const row = makeElement("div", "quality-row");
            row.append(makeElement("span", "", label), makeElement("b", "", text));
            qualityBox.appendChild(row);
        });
        qualityBox.appendChild(makeElement(
            "p", "card-description",
            "These are common estimates. If you were tired or paced badly, retest after 3 to 4 easy days."
        ));
        columns.appendChild(qualityBox);

        panel.appendChild(columns);
    }

    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    testResultOverlay = overlay;

    testResultKeyHandler = event => {
        if (event.key === "Escape") closeTestResultPanel();
    };
    document.addEventListener("keydown", testResultKeyHandler);

    const firstButton = panel.querySelector("button");
    if (firstButton) firstButton.focus();
}


// ------------------------------------------------------------
// LIVE RIDE SCREEN (shown only while a structured workout runs)
// Reads the existing workout state; it does not change it.
// ------------------------------------------------------------

const liveRidePanel = document.getElementById("liveRide");
const liveCache = {};
let liveRenderedWorkout = null;
let liveProfileSignature = "";
let liveIntervalRows = [];
let liveEdit = null;
let liveLastScrolledIndex = -1;

function L(id) {
    return liveCache[id] || (liveCache[id] = document.getElementById(id));
}

function setText(element, text) {
    if (element && element.textContent !== text) element.textContent = text;
}

function formatClock(totalSeconds) {
    const seconds = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(seconds / 3600);
    const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
    const rest = String(seconds % 60).padStart(2, "0");
    return hours > 0 ? hours + ":" + minutes + ":" + rest : minutes + ":" + rest;
}

function describeIntervalTarget(interval) {
    const time = formatShortTime(interval.durationSeconds);
    if (interval.type === "free") return time + " · free effort";
    if (isRampInterval(interval)) {
        return time + " · " + interval.watts + "–" + interval.endWatts + " W";
    }
    return time + " · " + interval.watts + " W";
}

function buildLiveIntervalList(workout) {
    const list = L("liveIntervalList");
    list.innerHTML = "";
    liveEdit = null;

    liveIntervalRows = workout.intervals.map((interval, index) => {
        const row = makeElement("div", "live-int");
        const number = makeElement("span", "n", String(index + 1));
        const name = makeElement("span", "name", interval.name || "Interval " + (index + 1));
        const state = makeElement("b", "state", "");

        const chips = makeElement("div", "chips");
        const makeChip = (kind, label) => {
            const chip = makeElement("button", "live-chip", "");
            chip.type = "button";
            chip.dataset.liveEdit = kind;
            chip.dataset.index = String(index);
            chip.setAttribute("aria-label", label + " of interval " + (index + 1) + ". Click to change.");
            return chip;
        };
        const timeChip = makeChip("time", "Duration");
        const wattsChip = makeChip("watts", "Target power");
        const arrow = makeElement("span", "live-arrow view-hidden", "→");
        const endChip = makeChip("end", "End power");
        endChip.classList.add("view-hidden");
        chips.append(timeChip, wattsChip, arrow, endChip);

        row.append(number, name, state, chips);
        list.appendChild(row);
        return { row, timeChip, wattsChip, arrow, endChip, state };
    });
}

function scrollLiveListToCurrent(index) {
    const list = L("liveIntervalList");
    const entry = liveIntervalRows[index];
    if (!list || !entry) return;

    const top = Math.max(
        0,
        entry.row.offsetTop - (list.clientHeight - entry.row.offsetHeight) / 2
    );
    if (typeof list.scrollTo === "function") {
        list.scrollTo({ top, behavior: "smooth" });
    } else {
        list.scrollTop = top;
    }
}

function parseDurationInput(text) {
    const value = String(text).trim().replace(",", ".");
    if (value === "") return NaN;
    if (value.includes(":")) {
        const [minutesText, secondsText] = value.split(":");
        const minutes = Number(minutesText);
        const seconds = Number(secondsText);
        if (!Number.isFinite(minutes) || !Number.isFinite(seconds) ||
            minutes < 0 || seconds < 0 || seconds >= 60) {
            return NaN;
        }
        return minutes + seconds / 60;
    }
    return Number(value);
}

function beginLiveEdit(index, kind, chip) {
    const workout = activeStructuredWorkout;
    const interval = workout && workout.intervals[index];
    if (!interval || index < structuredIntervalIndex) return;
    if (kind !== "time" && interval.type === "free") return;

    if (liveEdit) commitLiveEdit();

    const input = document.createElement("input");
    input.type = "text";
    input.className = "live-chip-input";
    input.inputMode = kind === "time" ? "decimal" : "numeric";
    input.setAttribute("aria-label",
        (kind === "time" ? "New duration (minutes, or mm:ss)" : "New power in watts") +
        " for interval " + (index + 1));
    input.value = kind === "time"
        ? formatShortTime(interval.durationSeconds)
        : String(kind === "end" ? interval.endWatts : interval.watts);

    input.addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            commitLiveEdit();
        } else if (event.key === "Escape") {
            event.preventDefault();
            cancelLiveEdit();
        }
    });
    input.addEventListener("blur", () => commitLiveEdit());

    liveEdit = { index, kind, chip, input };
    chip.replaceWith(input);
    input.focus();
    input.select();
}

function cancelLiveEdit() {
    if (!liveEdit) return;
    const { chip, input } = liveEdit;
    liveEdit = null;
    input.replaceWith(chip);
}

async function commitLiveEdit() {
    if (!liveEdit) return;

    const { index, kind, chip, input } = liveEdit;
    liveEdit = null;                       // so the blur after Enter does nothing
    const text = input.value.trim();
    input.replaceWith(chip);
    if (text === "") return;               // empty box: keep the old value

    const workout = activeStructuredWorkout;
    const interval = workout && workout.intervals[index];
    if (!interval || index < structuredIntervalIndex) return;

    const helper = document.createElement("input");

    if (kind === "time") {
        helper.value = String(parseDurationInput(text));
        await handleStructuredDurationChange(helper, interval, index, workout);
    } else if (kind === "watts" && !isRampInterval(interval)) {
        helper.value = text.replace(/\s*w$/i, "");
        await handleStructuredTargetPowerChange(helper, interval, index, workout);
    } else {
        // Start or end power of a ramp
        const value = Number(text.replace(/\s*w$/i, ""));
        if (!Number.isInteger(value) || value < 0 || value > 2000) {
            showError("Target power must be a whole number between 0 and 2000 watts.");
        } else {
            if (kind === "end") {
                interval.endWatts = value;
            } else {
                interval.watts = value;
            }
            rampLastWatts = null;
            if (index === structuredIntervalIndex && structuredWorkoutRunning) {
                setTrainerPower(
                    getIntervalWattsAt(interval, getCurrentIntervalElapsedMs())
                ).catch(error => console.warn("Ramp update failed:", error));
            }
        }
    }

    renderStructuredWorkout();
    renderLiveRide();
}

function handleLiveListClick(event) {
    const chip = event.target.closest("[data-live-edit]");
    if (!chip || chip.disabled) return;
    beginLiveEdit(Number(chip.dataset.index), chip.dataset.liveEdit, chip);
}

function buildLiveAxis(totalSeconds) {
    const axis = L("liveAxis");
    axis.innerHTML = "";
    for (let step = 0; step <= 4; step++) {
        const minutes = Math.round(totalSeconds * step / 4 / 60);
        axis.appendChild(makeElement("span", "", step === 4 ? minutes + " min" : String(minutes)));
    }
}

function formatLiveAverage(value, unit) {
    return typeof value === "number" && value > 0 ? value + " " + unit : "--";
}

function renderLiveRide() {
    if (!liveRidePanel) return;

    const workout = activeStructuredWorkout;
    const live = Boolean(workout) && !workout.manual && currentView === "ride";

    liveRidePanel.classList.toggle("view-hidden", !live);
    document.body.classList.toggle("workout-live", live);
    syncTargetAdjustControls();

    if (!live) {
        liveRenderedWorkout = null;
        return;
    }

    const intervals = workout.intervals;
    const index = Math.min(structuredIntervalIndex, intervals.length - 1);
    const interval = intervals[index];
    const totalSeconds = intervals.reduce((sum, item) => sum + item.durationSeconds, 0);

    if (liveRenderedWorkout !== workout) {
        liveRenderedWorkout = workout;
        liveProfileSignature = "";
        liveLastScrolledIndex = -1;
        buildLiveIntervalList(workout);
        setText(L("liveWorkoutName"), workout.name);
        setText(L("liveDescription"), workout.description || "");
    }

    const signature = intervals
        .map(item => [item.durationSeconds, item.watts, item.endWatts, item.type].join(":"))
        .join("|");
    if (signature !== liveProfileSignature) {
        liveProfileSignature = signature;
        renderWorkoutProfile(L("liveProfile"), intervals);
        buildLiveAxis(totalSeconds);
    }

    // Position in the workout
    const elapsed = getStructuredWorkoutElapsedSeconds();
    const percent = totalSeconds > 0
        ? Math.min(100, Math.max(0, elapsed / totalSeconds * 100)) : 0;
    L("liveBar").style.width = percent.toFixed(1) + "%";
    L("liveNow").style.left = percent.toFixed(1) + "%";
    L("liveFuture").style.left = percent.toFixed(1) + "%";
    setText(L("liveElapsed"), formatClock(elapsed));
    setText(L("liveTotal"), formatClock(totalSeconds));

    // Status
    const pill = L("liveStatus");
    const status = structuredWorkoutRunning
        ? "RUNNING" : (autoPausedByCadence ? "AUTO-PAUSED" : "PAUSED");
    setText(pill, status);
    pill.classList.toggle("paused", !structuredWorkoutRunning);
    setText(L("livePauseButton"), structuredWorkoutRunning ? "Pause" : "Resume");

    // Live numbers
    setText(L("livePower"), Number.isFinite(latestPowerWatts) ? String(Math.round(latestPowerWatts)) : "---");
    setText(L("liveCadence"), Number.isFinite(latestCadenceRpm) ? String(Math.round(latestCadenceRpm)) : "---");
    setText(L("liveHeartRate"), Number.isFinite(latestHeartRateBpm) ? String(Math.round(latestHeartRateBpm)) : "---");

    const free = interval.type === "free";
    const gearing = isGearShiftingInFreeInterval(interval);
    const freePanel = L("liveFreeRide");
    if (freePanel) freePanel.classList.toggle("view-hidden", !free);
    setText(L("liveTargetValue"), free
        ? (usesVirtualGears()
            ? "Gear " + (freeRide.gearIndex + 1) + " of " + VIRTUAL_GEARS.length
            : "Free effort")
        : getIntervalWattsAt(interval, getCurrentIntervalElapsedMs()) + " W");
    setText(L("liveTargetNote"), free
        ? (usesVirtualGears() ? "Free effort: shift gears to change resistance." : "No target: you set the pace.")
        : "");
    L("liveMinus").disabled = free && !gearing;
    L("livePlus").disabled = free && !gearing;
    setText(L("liveMinus"), gearing ? "−1" : "−5");
    setText(L("livePlus"), gearing ? "+1" : "+5");
    L("liveMinus").setAttribute("aria-label",
        gearing ? "Shift to an easier gear" : "Lower target by 5 watts");
    L("livePlus").setAttribute("aria-label",
        gearing ? "Shift to a harder gear" : "Raise target by 5 watts");

    const remainingMs = structuredIntervalRemainingMs -
        (structuredWorkoutRunning && structuredIntervalStartedAt !== null
            ? Date.now() - structuredIntervalStartedAt : 0);
    setText(L("liveIntervalLeft"), formatClock(Math.ceil(Math.max(0, remainingMs) / 1000)));
    setText(L("liveIntervalName"),
        (interval.name || "Interval") + " · " + (index + 1) + " of " + intervals.length);

    // Averages
    const stats = workout.intervalStats[index];
    const overall = getWorkoutOverallAverages(workout);
    const intervalHr = stats && stats.heartRateSamples
        ? getIntervalAverage(stats.heartRateSum, stats.heartRateSamples) : "--";
    setText(L("avgIntPower"), formatLiveAverage(stats ? getIntervalAverage(stats.powerSum, stats.powerSamples) : "--", "W"));
    setText(L("avgIntCadence"), formatLiveAverage(stats ? getIntervalAverage(stats.cadenceSum, stats.cadenceSamples) : "--", "rpm"));
    setText(L("avgIntHr"), formatLiveAverage(intervalHr, "bpm"));
    setText(L("avgAllPower"), formatLiveAverage(overall.power, "W"));
    setText(L("avgAllCadence"), formatLiveAverage(overall.cadence, "rpm"));
    setText(L("avgAllHr"), formatLiveAverage(overall.heartRate, "bpm"));
    setText(L("liveHrAverage"), "Average " + formatLiveAverage(overall.heartRate, "bpm"));

    const energy = getSessionEnergy();
    setText(L("liveCalories"), energy ? energy.kcal + " kcal" : "--");
    setText(L("liveKj"), energy ? "(" + Math.round(energy.kj) + " kJ of work)" : "");

    // Interval list
    liveIntervalRows.forEach((entry, i) => {
        const item = intervals[i];
        const editable = i >= index;
        const free = item.type === "free";
        const ramp = isRampInterval(item);

        entry.row.classList.toggle("current", i === index);
        entry.row.classList.toggle("done", i < index);

        setText(entry.timeChip, formatShortTime(item.durationSeconds));
        entry.timeChip.disabled = !editable;
        setText(entry.wattsChip, free ? "Free effort" : item.watts + " W");
        entry.wattsChip.disabled = !editable || free;
        entry.arrow.classList.toggle("view-hidden", !ramp);
        entry.endChip.classList.toggle("view-hidden", !ramp);
        if (ramp) {
            setText(entry.endChip, item.endWatts + " W");
            entry.endChip.disabled = !editable;
        }
        setText(entry.state, i < index ? "DONE" : i === index ? "NOW" : i === index + 1 ? "NEXT" : "");
    });

    // Bring the interval that is running into view inside the list.
    if (index !== liveLastScrolledIndex && !liveEdit) {
        liveLastScrolledIndex = index;
        scrollLiveListToCurrent(index);
    }

    // Devices
    const trainerConnected = Boolean(trainerServer && trainerServer.connected);
    const hrConnected = Boolean(heartRateDevice && heartRateDevice.gatt && heartRateDevice.gatt.connected);
    setText(L("liveTrainerStatus"), trainerConnected ? "Connected" : "Not connected");
    setText(L("liveHrStatus"), hrConnected ? "Connected" : "Not connected");
    setText(L("liveHrButton"), hrConnected ? "Disconnect" : "Connect");
}

function initLiveRideControls() {
    if (!liveRidePanel) return;

    L("liveMinus").addEventListener("click", () => adjustCurrentTarget(-5));
    L("livePlus").addEventListener("click", () => adjustCurrentTarget(5));

    L("livePauseButton").addEventListener("click", () => {
        if (!activeStructuredWorkout) return;
        if (structuredWorkoutRunning) {
            pauseStructuredWorkout();
        } else {
            resumeStructuredWorkout();
        }
    });

    L("liveStopButton").addEventListener("click", () => {
        if (activeStructuredWorkout && confirm("Stop and save this workout?")) {
            stopStructuredWorkout();
        }
    });

    L("liveHrButton").addEventListener("click", () => connectHeartRateMonitor());
    L("liveIntervalList").addEventListener("click", handleLiveListClick);
}


// ------------------------------------------------------------
// MANUAL SESSION (target power + START on the home page),
// CALORIES, AND SCROLLING TO THE FIT DOWNLOAD
// A manual session is a recorded workout with one open-ended
// interval: it gets auto-pause, the same averages and a FIT file.
// ------------------------------------------------------------

const MANUAL_SESSION_SECONDS = 24 * 3600;   // open-ended: never reached
const CALORIE_EFFICIENCY = 0.24;            // typical cycling efficiency
const sessionCaloriesDisplay = document.getElementById("sessionCalories");
const controlsCard = document.querySelector(".controls-card");

let energyCache = { recording: null, length: -1, lastTime: 0, kj: 0 };
let workoutWasActive = false;

function isManualSession() {
    // The ERG manual session only; a free ride session has no target to edit.
    return Boolean(
        activeStructuredWorkout &&
        activeStructuredWorkout.manual &&
        !activeStructuredWorkout.freeRide
    );
}

async function startManualSession(watts) {
    await startStructuredWorkout({
        name: "Manual ERG",
        manual: true,
        description: "",
        intervals: [{
            durationSeconds: MANUAL_SESSION_SECONDS,
            watts,
            name: "Manual ERG"
        }]
    });
}

function applyManualTargetFromDashboard() {
    if (!isManualSession()) return;

    const watts = Math.round(Number(targetWattsInput.value));
    if (!Number.isFinite(watts) || watts < 0 || watts > 2000) return;

    const interval = activeStructuredWorkout.intervals[0];
    if (interval.watts === watts) return;

    interval.watts = watts;
    if (structuredWorkoutRunning) {
        setTrainerPower(watts).catch(error => {
            showError("Could not update trainer power: " + error.message);
        });
    }
    renderStructuredWorkout();
}

// Keeps the big target field in step with the interval card and the
// +/- buttons while a manual session runs.
function syncManualSession() {
    if (controlsCard) {
        const shown = activeStructuredWorkout || displayedStructuredWorkout;
        controlsCard.classList.toggle("manual-session", Boolean(shown && shown.manual));
    }

    if (isManualSession() && document.activeElement !== targetWattsInput) {
        const watts = activeStructuredWorkout.intervals[0].watts;
        if (Number(targetWattsInput.value) !== watts) {
            targetWattsInput.value = watts;
        }
    }
}

// Energy: every recorded sample is one second of power in watts,
// so the sum of the samples is work in joules.
function workKilojoules(samples) {
    let joules = 0;
    samples.forEach(sample => {
        if (Number.isFinite(sample.power)) joules += sample.power;
    });
    return joules / 1000;
}

function caloriesFromKilojoules(kilojoules) {
    return Math.round(kilojoules / (4.184 * CALORIE_EFFICIENCY));
}

function caloriesFromSamples(samples) {
    return Math.min(65535, caloriesFromKilojoules(workKilojoules(samples)));
}

function getSessionEnergy() {
    const recording = fitRecording;
    if (!recording) return null;

    const samples = recording.samples;
    const lastTime = samples.length
        ? samples[samples.length - 1].timestamp.getTime() : 0;

    if (energyCache.recording !== recording ||
        energyCache.length !== samples.length ||
        energyCache.lastTime !== lastTime) {
        energyCache = {
            recording,
            length: samples.length,
            lastTime,
            kj: workKilojoules(samples)
        };
    }

    return { kj: energyCache.kj, kcal: caloriesFromKilojoules(energyCache.kj) };
}

function updateCaloriesDisplays() {
    const energy = getSessionEnergy();
    setText(sessionCaloriesDisplay, energy ? energy.kcal + " kcal" : "--");
}

// When a workout ends (finished, stopped or saved from the live
// screen) go back to the home page and show the FIT download.
function scrollToFitExport() {
    if (currentView !== "ride") showView("ride");

    setTimeout(() => {
        if (fitExportPanel && fitExportPanel.style.display !== "none") {
            fitExportPanel.scrollIntoView({ behavior: "smooth", block: "center" });
        }
    }, 300);
}

function watchWorkoutEnd() {
    const active = Boolean(activeStructuredWorkout);
    if (workoutWasActive && !active) scrollToFitExport();
    workoutWasActive = active;
}


// ------------------------------------------------------------
// HOME PAGE INTERVAL CARDS: show ramps and free efforts, and a
// profile chart of the workout
// ------------------------------------------------------------

let homeProfileSignature = "";

function updateIntervalCardKind(card, interval) {
    const ramp = isRampInterval(interval);
    const free = interval.type === "free";

    const badge = card.querySelector(".structured-type-badge");
    const targetLabel = card.querySelector(".structured-target-label");
    const endLabel = card.querySelector(".structured-end-label");
    const endInput = card.querySelector(".structured-end-watts");
    const note = card.querySelector(".structured-free-note");

    if (badge) {
        badge.classList.toggle("view-hidden", !ramp && !free);
        badge.classList.toggle("free", free);
        setText(badge, free ? "FREE EFFORT" : "RAMP");
    }

    targetLabel.classList.toggle("view-hidden", free);
    setLabelText(targetLabel, ramp ? "START POWER (W)" : "TARGET POWER (W)");

    endLabel.classList.toggle("view-hidden", !ramp);
    if (ramp && document.activeElement !== endInput) {
        endInput.value = interval.endWatts;
    }

    note.classList.toggle("view-hidden", !free);
}

async function handleStructuredEndPowerChange(input, interval, index, workout) {
    const value = Number(input.value);

    if (input.value.trim() === "" || !Number.isFinite(value) ||
        !Number.isInteger(value) || value < 0 || value > 2000) {
        input.value = Number.isFinite(interval.endWatts)
            ? interval.endWatts : interval.watts;
        showError("Target power must be a whole number between 0 and 2000 watts.");
        return;
    }

    interval.endWatts = value;
    rampLastWatts = null;

    if (activeStructuredWorkout === workout && structuredWorkoutRunning &&
        index === structuredIntervalIndex) {
        try {
            await setTrainerPower(
                getIntervalWattsAt(interval, getCurrentIntervalElapsedMs())
            );
        } catch (error) {
            showError("Could not update trainer power: " + error.message);
        }
    }

    renderStructuredWorkout();
}

function renderHomeProfile() {
    const element = document.getElementById("workoutProfileHome");
    if (!element) return;

    const workout = activeStructuredWorkout || displayedStructuredWorkout;
    const show = Boolean(workout) && !workout.manual;
    element.classList.toggle("view-hidden", !show);

    if (!show) {
        homeProfileSignature = "";
        return;
    }

    const signature = workout.intervals
        .map(item => [item.durationSeconds, item.watts, item.endWatts, item.type].join(":"))
        .join("|");
    if (signature !== homeProfileSignature) {
        homeProfileSignature = signature;
        renderWorkoutProfile(element, workout.intervals);
    }
}


// ============================================================
// 16B. FREE RIDE: FEEL, GRADE ADJUSTMENT AND VIRTUAL GEARS
// Free ride is the trainer's simulation mode (flat road, no target
// power). It is used whenever no workout is controlling the trainer
// and during free-effort intervals.
//
// With a cassette you shift on the bike. With a single cog there is
// nothing to shift, so "virtual gears" are emulated here: the app
// changes the simulated grade so the trainer produces the resistance
// a different gear would have given at the same cadence.
// ============================================================

const FREE_RIDE_STORAGE_KEY = "scruncyFreeRide";

// Resistance presets. crr is in 0.0001 units and cw in 0.01 kg/m, which
// is how the FTMS simulation command expects them. "Normal" equals the
// values that were previously hard-coded, so nothing changes by default.
const FREE_RIDE_FEEL = {
    light:  { label: "Light",  grade: 0,   crr: 30, cw: 40 },
    normal: { label: "Normal", grade: 0,   crr: 40, cw: 51 },
    firm:   { label: "Firm",   grade: 1.5, crr: 50, cw: 65 }
};

// Virtual gear ratios (chainring / cog), about 10% apart. The neutral
// gear is the one the trainer's own fixed gearing is assumed to match:
// there the trainer behaves exactly as it did before. Higher gears add
// resistance at the same cadence and lower gears take it away.
// If gear 7 does not feel "normal" on your cog, change NEUTRAL_GEAR_INDEX.
const VIRTUAL_GEARS = [1.40, 1.55, 1.70, 1.90, 2.10, 2.35, 2.60, 2.90, 3.20, 3.55, 3.90, 4.30];
const NEUTRAL_GEAR_INDEX = 6;

const WHEEL_CIRCUMFERENCE_M = 2.096;   // 700x25c
const VIRTUAL_MASS_KG = 80;            // rider + bike, used only for the gear maths
const GRAVITY = 9.81;

const MIN_FREE_RIDE_GRADE = -10;       // % sent to the trainer
const MAX_FREE_RIDE_GRADE = 25;
const GRADE_TRIM_MIN = -5;             // % the rider can add or remove
const GRADE_TRIM_MAX = 10;
const GRADE_TRIM_STEP = 0.5;

const FREE_RIDE_UPDATE_MS = 1000;      // at most one resistance update per second
const FREE_RIDE_MIN_GRADE_CHANGE = 0.15;

let freeRide = {
    drivetrain: "cassette",            // "cassette" or "cog"
    feel: "normal",
    gearIndex: NEUTRAL_GEAR_INDEX,
    gradeTrim: 0
};
let freeRideSmoothedCadence = 0;
let lastFreeRideGradeSent = null;
let lastFreeRideSentAt = 0;
let freeRideUpdateBusy = false;

function loadFreeRideSettings() {
    try {
        const stored = JSON.parse(localStorage.getItem(FREE_RIDE_STORAGE_KEY) || "null");
        if (!stored || typeof stored !== "object") return;

        if (stored.drivetrain === "cog" || stored.drivetrain === "cassette") {
            freeRide.drivetrain = stored.drivetrain;
        }
        if (FREE_RIDE_FEEL[stored.feel]) {
            freeRide.feel = stored.feel;
        }
        if (Number.isInteger(stored.gearIndex) &&
            stored.gearIndex >= 0 && stored.gearIndex < VIRTUAL_GEARS.length) {
            freeRide.gearIndex = stored.gearIndex;
        }
        if (typeof stored.gradeTrim === "number" && Number.isFinite(stored.gradeTrim)) {
            freeRide.gradeTrim = Math.min(
                GRADE_TRIM_MAX,
                Math.max(GRADE_TRIM_MIN, Math.round(stored.gradeTrim * 2) / 2)
            );
        }
    } catch (error) {
        console.warn("Could not read free ride settings:", error);
    }
}

function saveFreeRideSettings() {
    try {
        localStorage.setItem(FREE_RIDE_STORAGE_KEY, JSON.stringify(freeRide));
    } catch (error) {
        console.warn("Could not save free ride settings:", error);
    }
}

function usesVirtualGears() {
    return freeRide.drivetrain === "cog";
}

function getFreeRideFeel() {
    return FREE_RIDE_FEEL[freeRide.feel] || FREE_RIDE_FEEL.normal;
}

function clampFreeRideGrade(percent) {
    return Math.min(MAX_FREE_RIDE_GRADE, Math.max(MIN_FREE_RIDE_GRADE, percent));
}

// Grade (in %) to send to the trainer right now.
//
// The rider is imagined on a flat road (plus any grade adjustment) in
// the chosen virtual gear. At speed v_virtual the road asks for the force
// F_virtual. The trainer's flywheel turns at v_trainer for the same
// cadence, so it has to apply F_virtual * (v_virtual / v_trainer), which
// is simply F_virtual * (virtual ratio / trainer ratio). We then solve the
// trainer's own simulation equation for the grade that gives that force.
function computeFreeRideGradePercent() {
    const feel = getFreeRideFeel();
    const roadGrade = feel.grade + freeRide.gradeTrim;

    if (!usesVirtualGears() || freeRide.gearIndex === NEUTRAL_GEAR_INDEX) {
        return clampFreeRideGrade(roadGrade);
    }

    const crr = feel.crr / 10000;
    const cw = feel.cw / 100;
    const weight = VIRTUAL_MASS_KG * GRAVITY;

    const trainerRatio = VIRTUAL_GEARS[NEUTRAL_GEAR_INDEX];
    const ratio = VIRTUAL_GEARS[freeRide.gearIndex] / trainerRatio;

    const trainerSpeed =
        freeRideSmoothedCadence * trainerRatio * WHEEL_CIRCUMFERENCE_M / 60;
    const virtualSpeed = trainerSpeed * ratio;

    const virtualForce =
        weight * (crr + roadGrade / 100) + cw * virtualSpeed * virtualSpeed;
    const trainerForce = virtualForce * ratio;
    const trainerGrade =
        (trainerForce - cw * trainerSpeed * trainerSpeed) / weight - crr;

    return clampFreeRideGrade(trainerGrade * 100);
}

function getVirtualSpeedKmh() {
    const cadence = Number.isFinite(latestCadenceRpm) ? latestCadenceRpm : 0;
    const ratio = VIRTUAL_GEARS[freeRide.gearIndex];
    return cadence * ratio * WHEEL_CIRCUMFERENCE_M * 0.06;
}

async function sendFreeRideParameters(gradePercent) {
    const feel = getFreeRideFeel();

    const bytes = new Uint8Array(7);
    const view = new DataView(bytes.buffer);
    view.setUint8(0, 0x11);                                    // Set Indoor Bike Simulation Parameters
    view.setInt16(1, 0, true);                                 // Wind speed: 0
    view.setInt16(3, Math.round(gradePercent * 100), true);    // Grade, 0.01 % units
    view.setUint8(5, feel.crr);                                // Rolling resistance
    view.setUint8(6, feel.cw);                                 // Wind resistance coefficient

    lastFreeRideSentAt = Date.now();
    await sendControlCommand(bytes);
    lastFreeRideGradeSent = gradePercent;
}

function trackFreeRideCadence() {
    const cadence = Number.isFinite(latestCadenceRpm) ? latestCadenceRpm : 0;
    // Called every 200 ms: smooth so resistance does not jitter with cadence.
    freeRideSmoothedCadence += (cadence - freeRideSmoothedCadence) * 0.25;
    if (freeRideSmoothedCadence < 0.5) freeRideSmoothedCadence = 0;
}

// Called every timer tick. With virtual gears the right grade depends on
// cadence, so it is refreshed about once a second while free ride is on.
async function updateFreeRideResistance(force = false) {
    if (!freeRideActive || freeRideUpdateBusy || advancingInterval) return;
    if (!trainerServer || !trainerServer.connected || !trainerControlled) return;

    const now = Date.now();
    if (!force) {
        if (pendingControlResolve) return;
        if (now - lastFreeRideSentAt < FREE_RIDE_UPDATE_MS) return;
    }

    const grade = computeFreeRideGradePercent();
    if (!force && lastFreeRideGradeSent !== null &&
        Math.abs(grade - lastFreeRideGradeSent) < FREE_RIDE_MIN_GRADE_CHANGE) {
        return;
    }

    freeRideUpdateBusy = true;
    try {
        await sendFreeRideParameters(grade);
    } catch (error) {
        console.warn("Free ride resistance update failed:", error);
    } finally {
        freeRideUpdateBusy = false;
    }
}

function applyFreeRideChange() {
    saveFreeRideSettings();
    updateFreeRideUi();

    if (!trainerServer || !trainerServer.connected || !trainerControlled) return;

    if (freeRideActive) {
        updateFreeRideResistance(true);
    } else if (!activeStructuredWorkout) {
        switchToFreeRide().catch(error => {
            console.warn("Could not apply free ride settings:", error);
        });
    }
    // While a workout holds the trainer in ERG the settings are stored and
    // used the next time free ride starts.
}

function setDrivetrain(value) {
    if (value !== "cassette" && value !== "cog") return;
    if (freeRide.drivetrain === value) return;
    freeRide.drivetrain = value;
    applyFreeRideChange();
}

function setFreeRideFeel(value) {
    if (!FREE_RIDE_FEEL[value] || freeRide.feel === value) return;
    freeRide.feel = value;
    applyFreeRideChange();
}

function shiftVirtualGear(direction) {
    if (!usesVirtualGears()) return false;

    const next = Math.min(
        VIRTUAL_GEARS.length - 1,
        Math.max(0, freeRide.gearIndex + direction)
    );
    if (next === freeRide.gearIndex) return false;

    freeRide.gearIndex = next;
    applyFreeRideChange();
    return true;
}

function adjustGradeTrim(direction) {
    const next = Math.round((freeRide.gradeTrim + direction * GRADE_TRIM_STEP) * 10) / 10;
    const clamped = Math.min(GRADE_TRIM_MAX, Math.max(GRADE_TRIM_MIN, next));
    if (clamped === freeRide.gradeTrim) return;

    freeRide.gradeTrim = clamped;
    applyFreeRideChange();
}

// True while a free-effort interval is running and the rider can shift.
function isGearShiftingInFreeInterval(interval) {
    return Boolean(interval) &&
        interval.type === "free" &&
        usesVirtualGears() &&
        freeRideActive;
}

function formatGrade(value, showPlus) {
    const rounded = Math.round(value * 10) / 10;
    const sign = rounded < 0 ? "\u2212" : (showPlus && rounded > 0 ? "+" : "");
    return sign + Math.abs(rounded).toFixed(1) + "%";
}

function isFreeRideSession() {
    return Boolean(activeStructuredWorkout && activeStructuredWorkout.freeRide);
}

// True when the free ride controls are the relevant ones: no workout is
// running, a free ride session is running, or the current interval of a
// workout is a free effort.
function isFreeRideContext() {
    if (!activeStructuredWorkout || activeStructuredWorkout.freeRide) return true;
    const interval = activeStructuredWorkout.intervals[structuredIntervalIndex];
    return Boolean(interval) && interval.type === "free";
}

// A free ride session is a recorded workout made of one open-ended free
// effort. It reuses the manual-session screen (no workout profile, elapsed
// time only), autopause and the FIT file.
function startFreeRideSession() {
    return startStructuredWorkout({
        name: "Free ride",
        manual: true,
        freeRide: true,
        description: "",
        intervals: [{
            durationSeconds: MANUAL_SESSION_SECONDS,
            watts: 0,
            type: "free",
            name: "Free ride"
        }]
    });
}

function stopFreeRideSession() {
    if (isFreeRideSession()) return stopStructuredWorkout();
}

// Both copies of the panel (Ride page and live workout screen) share the
// same markup and are updated together.
function updateFreeRideUi() {
    const panels = document.querySelectorAll(".free-ride-panel");
    if (panels.length === 0) return;

    const connected = Boolean(trainerServer && trainerServer.connected && trainerControlled);
    const gears = usesVirtualGears();
    const session = isFreeRideSession();

    let status = "TRAINER NOT CONNECTED";
    if (connected) {
        if (freeRideActive && lastFreeRideGradeSent !== null) {
            status = "FREE RIDE \u00b7 " + formatGrade(lastFreeRideGradeSent, false) + " GRADE";
        } else {
            status = activeStructuredWorkout ? "ERG IN USE" : "STANDBY";
        }
    }

    const cadence = Number.isFinite(latestCadenceRpm) ? latestCadenceRpm : 0;
    const speedText = cadence > 0 ? String(Math.round(getVirtualSpeedKmh())) : "--";
    const gearNote =
        (freeRide.gearIndex === NEUTRAL_GEAR_INDEX ? "Matches the trainer's own feel. " : "") +
        "Virtual speed " + speedText + " km/h";

    const help = gears
        ? "Applies when no workout is controlling the trainer and during free-effort intervals. " +
          "Shift here or with the \u2191 and \u2193 keys. Gear " + (NEUTRAL_GEAR_INDEX + 1) +
          " keeps the trainer's own resistance; higher gears add resistance at the same cadence, lower gears take it away."
        : "Applies when no workout is controlling the trainer and during free-effort intervals. " +
          "Feel and grade adjustment change how much resistance the trainer simulates. Shift on your bike as usual.";

    panels.forEach(panel => {
        const part = name => panel.querySelector('[data-fr="' + name + '"]');
        const action = name => panel.querySelector('[data-fr-action="' + name + '"]');

        setText(part("status"), status);

        panel.querySelectorAll("[data-drivetrain]").forEach(button => {
            const active = button.dataset.drivetrain === freeRide.drivetrain;
            button.classList.toggle("active", active);
            button.setAttribute("aria-pressed", String(active));
        });
        panel.querySelectorAll("[data-feel]").forEach(button => {
            const active = button.dataset.feel === freeRide.feel;
            button.classList.toggle("active", active);
            button.setAttribute("aria-pressed", String(active));
        });

        const gearGroup = part("gear-group");
        if (gearGroup) gearGroup.classList.toggle("view-hidden", !gears);
        setText(part("gear-value"), String(freeRide.gearIndex + 1));
        setText(part("gear-of"), " / " + VIRTUAL_GEARS.length);
        setText(part("gear-note"), gearNote);

        const gearDown = action("gear-down");
        const gearUp = action("gear-up");
        if (gearDown) gearDown.disabled = freeRide.gearIndex <= 0;
        if (gearUp) gearUp.disabled = freeRide.gearIndex >= VIRTUAL_GEARS.length - 1;

        setText(part("grade-value"), formatGrade(freeRide.gradeTrim, true));
        const gradeDown = action("grade-down");
        const gradeUp = action("grade-up");
        if (gradeDown) gradeDown.disabled = freeRide.gradeTrim <= GRADE_TRIM_MIN;
        if (gradeUp) gradeUp.disabled = freeRide.gradeTrim >= GRADE_TRIM_MAX;

        setText(part("help"), help);

        const start = action("start-session");
        const stop = action("stop-session");
        if (start) start.disabled = !connected || Boolean(activeStructuredWorkout);
        if (stop) stop.disabled = !session;
    });
}

// The live workout screen shows a copy of the Ride feel card, without the
// session buttons. It is only visible during a free-effort interval.
function buildLiveFreeRidePanel() {
    const source = document.querySelector(".free-ride-card");
    const target = document.getElementById("liveFreeRide");
    if (!source || !target) return;

    target.innerHTML = source.innerHTML;
    target.querySelectorAll(".free-ride-session").forEach(element => element.remove());

    const eyebrow = target.querySelector(".eyebrow");
    if (eyebrow) eyebrow.textContent = "FREE EFFORT";
}

function initFreeRideControls() {
    loadFreeRideSettings();
    buildLiveFreeRidePanel();

    // One listener serves both copies of the panel.
    document.addEventListener("click", event => {
        const button = event.target.closest(".free-ride-panel button");
        if (!button || button.disabled) return;

        if (button.dataset.drivetrain) {
            setDrivetrain(button.dataset.drivetrain);
        } else if (button.dataset.feel) {
            setFreeRideFeel(button.dataset.feel);
        } else {
            switch (button.dataset.frAction) {
                case "gear-down": shiftVirtualGear(-1); break;
                case "gear-up": shiftVirtualGear(1); break;
                case "grade-down": adjustGradeTrim(-1); break;
                case "grade-up": adjustGradeTrim(1); break;
                case "start-session": startFreeRideSession(); break;
                case "stop-session": stopFreeRideSession(); break;
            }
        }
    });

    // Up / down arrow keys shift gears while the free ride controls apply.
    document.addEventListener("keydown", event => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        if (event.defaultPrevented || event.altKey || event.ctrlKey ||
            event.metaKey || event.shiftKey) return;

        const target = event.target;
        if (target && (target.isContentEditable ||
            /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName))) return;

        if (!usesVirtualGears() || !freeRideActive || !isFreeRideContext() ||
            currentView !== "ride" || testResultOverlay) return;

        event.preventDefault();
        shiftVirtualGear(event.key === "ArrowUp" ? 1 : -1);
    });

    updateFreeRideUi();
}


// ------------------------------------------------------------
// START-UP OF THE NEW FEATURES
// ------------------------------------------------------------

function initNewFeatures() {
    loadFtp();

    navTabs.forEach(tab => {
        tab.addEventListener("click", () => showView(tab.dataset.nav));
    });

    if (ftpInput) {
        ftpInput.addEventListener("change", () => setFtp(ftpInput.value));
    }

    if (librarySearchInput) {
        librarySearchInput.addEventListener("input", () => {
            librarySearchText = librarySearchInput.value;
            renderWorkoutLibrary();
        });
    }
    if (libraryFilterBar) libraryFilterBar.addEventListener("click", handleLibraryClick);
    if (workoutLibraryGrid) workoutLibraryGrid.addEventListener("click", handleLibraryClick);

    // Rows created before this code ran (none) or by the builder buttons.
    intervalList.addEventListener("change", event => {
        if (event.target.classList.contains("interval-type")) {
            syncIntervalRowType(event.target.closest(".workout-interval"));
            updateWorkoutSummary();
        }
    });

    if (addRampButton) {
        addRampButton.addEventListener("click", () => {
            createIntervalRow(10, 120, { endWatts: 150 });
        });
    }
    if (addFreeEffortButton) {
        addFreeEffortButton.addEventListener("click", () => {
            createIntervalRow(5, getFtp(), { type: "free" });
        });
    }
    if (addSetButton) addSetButton.addEventListener("click", addRepeatSetFromInputs);

    if (targetMinusButton) {
        targetMinusButton.addEventListener("click", () => adjustCurrentTarget(-5));
    }
    if (targetPlusButton) {
        targetPlusButton.addEventListener("click", () => adjustCurrentTarget(5));
    }

    initLiveRideControls();
    initFreeRideControls();

    decreaseButton.addEventListener("click", applyManualTargetFromDashboard);
    increaseButton.addEventListener("click", applyManualTargetFromDashboard);
    targetWattsInput.addEventListener("change", applyManualTargetFromDashboard);

    renderLibraryFilters();
    syncTargetAdjustControls();
    updateBuilderExtras();
    showView("ride");
}


// ------------------------------------------------------------
// 17. INITIALISE THE APP
// ------------------------------------------------------------

loadSavedWorkouts();

ensureHeartRateControls();
ensureFitExportPanel();

updateWorkoutSummary();

renderStructuredWorkout();

setConnectionStatus("NOT CONNECTED");

setWorkoutState("ready");

updateButtonStates();

initNewFeatures();

ticker = setInterval(updateWorkoutTimer, 200);

console.log("SCRUNCY app.js loaded successfully.");