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

    // Remove every power reading from the start of the zero-cadence period,
    // not just the FIT samples. These readings also feed PACE's displayed
    // interval and overall average power calculations.
    activeStructuredWorkout.intervalStats.forEach(stats => {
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
            !connected || !manualERGActive;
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


async function sendControlCommand(command) {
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

async function switchToFreeRide() {
    await sendControlCommand([
        0x11,
        0x00, 0x00, // Wind speed: 0
        0x00, 0x00, // Grade: 0%
        40,         // Rolling resistance
        51          // Wind resistance coefficient
    ]);

    console.log("Trainer switched to free ride.");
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
        active: true,
        lastSampleAt: 0,
        activeTimerMs: 0,
        activeSegmentStartedAt: Date.now()
    };

    fitRecording.events.push({ timestamp: startTime, eventType: 0 });
    startFitLap(0);
    recordFitSample(true);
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

function recordFitSample(force = false) {
    if (!fitRecording || !fitRecording.active || !structuredWorkoutRunning) {
        return;
    }

    const now = Date.now();
    if (!force && now - fitRecording.lastSampleAt < 1000) {
        return;
    }

    const sample = {
        timestamp: new Date(now),
        power: Number.isFinite(latestPowerWatts)
            ? Math.max(0, Math.min(65534, Math.round(latestPowerWatts)))
            : null,
        cadence: Number.isFinite(latestCadenceRpm)
            ? Math.max(0, Math.min(254, Math.round(latestCadenceRpm)))
            : null,
        heartRate: Number.isFinite(latestHeartRateBpm)
            ? Math.max(1, Math.min(255, Math.round(latestHeartRateBpm)))
            : null
    };

    // Merge sensor updates received during the same FIT second instead of dropping HR updates.
    const fitSecond = Math.floor(now / 1000);
    if (fitRecording.samples.length) {
        const lastSample = fitRecording.samples[fitRecording.samples.length - 1];
        const previousSecond = Math.floor(lastSample.timestamp.getTime() / 1000);
        if (fitSecond < previousSecond) return;
        if (fitSecond === previousSecond) {
            if (sample.power !== null) lastSample.power = sample.power;
            if (sample.cadence !== null) lastSample.cadence = sample.cadence;
            if (sample.heartRate !== null) lastSample.heartRate = sample.heartRate;
            return;
        }
    }

    fitRecording.samples.push(sample);
    if (fitRecording.currentLap) {
        fitRecording.currentLap.samples.push(sample);
    }
    fitRecording.lastSampleAt = now;
}

function pauseFitRecording(effectivePauseTime = Date.now(), discardSamplesFrom = null) {
    if (!fitRecording || !fitRecording.active) return;

    if (discardSamplesFrom === null) {
        // Manual pause: retain the final sample at the moment the user pressed Pause.
        recordFitSample(true);
    } else {
        // Automatic pause: remove the 10-second zero-cadence detection window.
        fitRecording.samples = fitRecording.samples.filter(
            sample => sample.timestamp.getTime() < discardSamplesFrom
        );
        if (fitRecording.currentLap) {
            fitRecording.currentLap.samples =
                fitRecording.currentLap.samples.filter(
                    sample => sample.timestamp.getTime() < discardSamplesFrom
                );
        }
        fitRecording.lastSampleAt = fitRecording.samples.length
            ? fitRecording.samples[fitRecording.samples.length - 1].timestamp.getTime()
            : 0;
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
    recordFitSample(true);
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

    // Fill gaps in the power stream while the workout timer is running.
    // Garmin Connect calculates Max Average Power over elapsed time and can
    // treat seconds with no FIT power record as zero. Carrying the last known
    // power forward for missing seconds prevents sensor-reporting gaps from
    // artificially lowering the 20-minute maximum average. Actual timer pauses
    // are not filled: Garmin should continue to treat paused time as zero.
    const fitSamplesForExport = [];
    const orderedSamples = [...recording.samples].sort(
        (a, b) => a.timestamp.getTime() - b.timestamp.getTime()
    );

    orderedSamples.forEach((sample, index) => {
        fitSamplesForExport.push(sample);
        const nextSample = orderedSamples[index + 1];
        if (!nextSample || !Number.isFinite(sample.power)) return;

        const sampleTime = sample.timestamp.getTime();
        const nextSampleTime = nextSample.timestamp.getTime();
        if (nextSampleTime - sampleTime <= 1500) return;

        const timerStoppedBetweenSamples = recording.events.some(event =>
            event.eventType === 1 &&
            event.timestamp.getTime() > sampleTime &&
            event.timestamp.getTime() < nextSampleTime
        );
        if (timerStoppedBetweenSamples) return;

        for (let missingTime = sampleTime + 1000;
             missingTime < nextSampleTime - 250;
             missingTime += 1000) {
            fitSamplesForExport.push({
                timestamp: new Date(missingTime),
                power: sample.power,
                cadence: null,
                heartRate: null
            });
        }
    });

    // Timer events and sensor records are written in timestamp order.
    const timeline = [];
    recording.events.forEach(event => timeline.push({ kind: "event", value: event }));
    fitSamplesForExport.forEach(sample => timeline.push({ kind: "record", value: sample }));
    timeline.sort((a, b) => {
        const timeDifference = a.value.timestamp - b.value.timestamp;
        if (timeDifference !== 0) return timeDifference;
        // At the same timestamp, write a final sensor record before timer-stop.
        if (a.kind === "event" && a.value.eventType === 0) return -1;
        if (b.kind === "event" && b.value.eventType === 0) return 1;
        if (a.kind === "event" && a.value.eventType === 1) return 1;
        if (b.kind === "event" && b.value.eventType === 1) return -1;
        return 0;
    });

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
            totalTimerTime: Math.max(0, lap.activeTimerMs / 1000),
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
        totalTimerTime: timerSeconds,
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
            " · " + fitRecording.samples.length + " recorded data points.";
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

        await setTrainerPower(watts);
        await startTrainer();

        manualERGActive = true;

        sessionElapsedBeforePause = 0;
        sessionStartedAt = Date.now();

        setWorkoutState("running");

        console.log("Manual ERG started.");

    } catch (error) {
        showError(error.message);
    }
}


async function stopManualERG() {
    try {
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

function createIntervalRow(durationMinutes = 5, watts = 150) {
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
            intervals.push({
                durationSeconds: Math.round(durationMinutes * 60),
                watts: Math.round(watts)
            });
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
}


function handleIntervalListChange(event) {
    if (
        event.target.classList.contains("interval-duration") ||
        event.target.classList.contains("interval-watts")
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
        intervals
    };

    savedWorkouts.push(workout);

    saveWorkoutsToStorage();
    renderSavedWorkouts();

    alert("Workout saved successfully.");

    workoutNameInput.value = "";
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
    intervalList.innerHTML = "";

    workout.intervals.forEach(interval => {
        createIntervalRow(
            interval.durationSeconds / 60,
            interval.watts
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
            await setTrainerPower(newWatts);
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
        footer.style.gridTemplateColumns = "2fr 1fr 1fr";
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

        card.querySelector("h4").textContent =
            "Interval " + (index + 1) +
            " · " + formatShortTime(interval.durationSeconds);

        const targetInput = card.querySelector(".structured-target-watts");
        // Do not overwrite the value while the user is actively typing.
        if (document.activeElement !== targetInput) {
            targetInput.value = interval.watts;
        }

        const durationInput = card.querySelector(".structured-duration-minutes");
        if (document.activeElement !== durationInput) {
            durationInput.value = (interval.durationSeconds / 60).toFixed(1);
        }

        const intervalElapsed = getStructuredIntervalElapsedSeconds(workout, index);
        const intervalTimeValue = card.querySelector(
            ".structured-interval-time strong"
        );
        intervalTimeValue.textContent =
            formatShortTime(intervalElapsed) +
            " / " +
            formatShortTime(interval.durationSeconds);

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
            watts: Number(interval.watts)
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
                heartRateSum: 0,
                heartRateSamples: 0
            })),
            completed: false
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

        await setTrainerPower(firstInterval.watts);
        await startTrainer();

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

        await setTrainerPower(interval.watts);
        await startTrainer();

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

        await setTrainerPower(nextInterval.watts);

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

    // Freeze the workout clock and save the completed portion as a FIT activity.
    recordFitSample(true);
    if (sessionStartedAt !== null) {
        sessionElapsedBeforePause += (Date.now() - sessionStartedAt) / 1000;
    }
    sessionStartedAt = null;
    structuredWorkoutRunning = false;
    structuredIntervalStartedAt = null;
    await finalizeFitRecording();

    try {
        await stopTrainer();
        await switchToFreeRide();
    } catch (error) {
        console.error("Could not stop trainer or switch to free ride:", error);
    }

    activeStructuredWorkout = null;
    sessionElapsedBeforePause = 0;

    setWorkoutState("ready");

    renderStructuredWorkout();

    console.log("Workout stopped. Free ride mode.");
}



// ------------------------------------------------------------
// 15. WORKOUT TIMER TICK
// ------------------------------------------------------------

async function updateWorkoutTimer() {
    updateSessionTimer();

    if (!activeStructuredWorkout || !structuredWorkoutRunning) {
        return;
    }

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

ticker = setInterval(updateWorkoutTimer, 200);

console.log("SCRUNCY app.js loaded successfully.");