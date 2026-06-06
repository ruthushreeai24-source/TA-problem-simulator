// Sleeping Teaching Assistant Synchronization Simulator

// --- Semaphores Implementation ---
class Semaphore {
    constructor(initialValue = 0, name = 'Semaphore') {
        this.value = initialValue;
        this.queue = [];
        this.name = name;
    }

    async wait() {
        if (this.value > 0) {
            this.value--;
            return Promise.resolve();
        } else {
            return new Promise((resolve) => {
                this.queue.push(resolve);
            });
        }
    }

    signal() {
        if (this.queue.length > 0) {
            const next = this.queue.shift();
            next();
        } else {
            this.value++;
        }
    }

    clear() {
        this.queue = [];
    }
}

// --- Simulation State ---
let numChairs = 3;
let waitingStudents = 0;
let nextStudentId = 1;
let simSpeed = 1.0;
let helpDurationBase = 3000; // ms
let autoSpawnIntervalId = null;
let isSimulationPaused = false;
let simulationRunning = true;
let isTaSleeping = true;
let wasSleeping = true; // Track if TA was sleeping to log wake up event

// Semaphores & Mutex
let sem_students = new Semaphore(0, 'sem_students');
let sem_ta = new Semaphore(0, 'sem_ta');
let mutex = new Semaphore(1, 'mutex');

// UI and Stats Tracking
const stats = {
    totalArrivals: 0,
    helpedCount: 0,
    balkedCount: 0,
    totalWaitTime: 0, // mock statistics
    sleepingTime: 0,
    activeTime: 0
};

// Simulation start timestamp for TA utilization calculation
let lastStateChangeTime = Date.now();
let taState = 'SLEEPING'; // SLEEPING, HELPING, IDLE_AWAKE

// FIFO queue of waiting students
let waitingQueue = []; // stores studentIds in arrival order

// --- UI Helper Functions ---
function updateStatsUI() {
    document.getElementById('stat-total').innerText = stats.totalArrivals;
    document.getElementById('stat-helped').innerText = stats.helpedCount;
    document.getElementById('stat-balked').innerText = stats.balkedCount;
    
    // Calculate simulated utilization
    const totalTime = stats.sleepingTime + stats.activeTime || 1;
    const utilization = Math.round((stats.activeTime / totalTime) * 100);
    document.getElementById('stat-util').innerText = `${utilization}%`;
}

function updateTaStateTime(newState) {
    const now = Date.now();
    const duration = now - lastStateChangeTime;
    
    if (taState === 'SLEEPING') {
        stats.sleepingTime += duration;
    } else if (taState === 'HELPING') {
        stats.activeTime += duration;
    }
    
    taState = newState;
    lastStateChangeTime = now;
}

function logEvent(message, type = 'system') {
    const consoleEl = document.getElementById('log-console');
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    
    const entry = document.createElement('div');
    entry.className = `log-entry ${type}`;
    entry.innerHTML = `<span class="timestamp">[${timeStr}]</span> ${message}`;
    
    consoleEl.appendChild(entry);
    consoleEl.scrollTop = consoleEl.scrollHeight;
}

// Utility delay function respecting simulation speed and pause
function delay(ms) {
    return new Promise((resolve) => {
        const adjustedMs = ms / simSpeed;
        
        let timeLeft = adjustedMs;
        const checkInterval = 50;
        
        const timer = setInterval(() => {
            if (isSimulationPaused) {
                return; // Do nothing, keep waiting
            }
            timeLeft -= checkInterval;
            if (timeLeft <= 0) {
                clearInterval(timer);
                resolve();
            }
        }, checkInterval);
    });
}

// Visual highlighting of Pseudocode
function highlightLine(thread, lineId) {
    // Clear active highlights in this thread
    const lines = document.querySelectorAll(`.${thread}-code .code-line`);
    lines.forEach(line => line.classList.remove('active'));
    
    if (lineId) {
        const el = document.getElementById(`${thread}-${lineId}`);
        if (el) el.classList.add('active');
    }
}

// --- Visual Canvas Rendering ---
function renderChairs() {
    const chairsContainer = document.getElementById('chairs-list');
    chairsContainer.innerHTML = '';
    
    for (let i = 0; i < numChairs; i++) {
        const slot = document.createElement('div');
        slot.className = 'chair-slot';
        slot.id = `chair-${i}`;
        
        // In FIFO queue, the first element (index 0) is at the front
        const studentId = i < waitingQueue.length ? waitingQueue[i] : null;
        if (studentId !== null) {
            slot.classList.add('occupied');
            slot.innerHTML = `<div class="student-tag">👨‍🎓<br><span style="font-size:0.75rem">S${studentId}</span></div>`;
        } else {
            slot.innerHTML = '🪑';
        }
        
        const indexLabel = document.createElement('span');
        indexLabel.className = 'chair-index';
        indexLabel.innerText = `Chair ${i + 1}`;
        slot.appendChild(indexLabel);
        
        chairsContainer.appendChild(slot);
    }
}

function updateTaVisuals(state, studentId = null) {
    const taChar = document.getElementById('ta-character');
    const spot = document.getElementById('active-student-spot');
    
    if (state === 'SLEEPING') {
        taChar.className = 'ta-character sleeping';
        taChar.innerText = '😴';
        if (!taChar.querySelector('.sleep-zzz')) {
            const zzz = document.createElement('div');
            zzz.className = 'sleep-zzz';
            taChar.appendChild(zzz);
        }
        spot.className = 'active-student-spot';
        spot.innerHTML = 'Empty';
    } else if (state === 'HELPING') {
        taChar.className = 'ta-character helping';
        taChar.innerText = '👨‍🏫';
        const zzz = taChar.querySelector('.sleep-zzz');
        if (zzz) zzz.remove();
        
        spot.className = 'active-student-spot occupied';
        spot.innerHTML = `👨‍🎓 S${studentId}`;
    } else { // IDLE_AWAKE
        taChar.className = 'ta-character';
        taChar.innerText = '😐';
        const zzz = taChar.querySelector('.sleep-zzz');
        if (zzz) zzz.remove();
        
        spot.className = 'active-student-spot';
        spot.innerHTML = 'Empty';
    }
}

// Trigger screen flash
function flashWorkspace(elementId, className) {
    const el = document.getElementById(elementId);
    el.classList.remove(className);
    void el.offsetWidth; // Trigger reflow
    el.classList.add(className);
}

// Show flyout emoji when student leaves/balks
function triggerBalkAnimation() {
    const container = document.getElementById('canvas-container');
    const flyout = document.createElement('div');
    flyout.className = 'balked-flyout';
    flyout.innerText = '🚶‍♂️❌';
    container.appendChild(flyout);
    
    setTimeout(() => {
        flyout.remove();
    }, 2000);
}

// --- Main Processes ---

// TA Process (Continuous loop running in background)
async function taProcess() {
    updateTaStateTime('SLEEPING');
    updateTaVisuals('SLEEPING');
    logEvent("TA is sleeping...", 'sleep');
    
    while (simulationRunning) {
        // Line: Wait for a student to arrive
        highlightLine('ta', 'wait-student');
        await sem_students.wait();
        
        // TA is woken up or picks a student
        if (wasSleeping) {
            logEvent("TA woke up", 'system');
            wasSleeping = false;
        }
        
        updateTaStateTime('IDLE_AWAKE');
        updateTaVisuals('IDLE_AWAKE');
        highlightLine('ta', 'acquire-mutex');
        await mutex.wait();
        
        // Decrement waiting students count
        highlightLine('ta', 'decrement-waiting');
        waitingStudents--;
        
        // Find who is the next student in queue (FIFO)
        let targetStudentId = waitingQueue.shift();
        
        renderChairs();
        
        logEvent("TA is helping a student", 'help');
        logEvent(`Students waiting: ${waitingStudents}`, 'system');
        
        // Signal that TA is ready to assist
        highlightLine('ta', 'signal-ta');
        sem_ta.signal();
        
        // Release mutex
        highlightLine('ta', 'release-mutex');
        mutex.signal();
        
        // Help the student
        if (targetStudentId !== null) {
            updateTaStateTime('HELPING');
            updateTaVisuals('HELPING', targetStudentId);
            highlightLine('ta', 'help-student');
            
            // Wait for student completion
            await delay(helpDurationBase);
            
            logEvent("TA finished helping student", 'help');
            stats.helpedCount++;
            updateStatsUI();
        }
        
        // Check if queue is empty to sleep
        await mutex.wait();
        const queueEmpty = (waitingStudents === 0);
        mutex.signal();
        
        if (queueEmpty) {
            updateTaStateTime('SLEEPING');
            updateTaVisuals('SLEEPING');
            logEvent("TA is sleeping...", 'sleep');
            wasSleeping = true;
        } else {
            updateTaStateTime('IDLE_AWAKE');
            updateTaVisuals('IDLE_AWAKE');
        }
        
        await delay(300); 
    }
}

// Student Process
async function studentProcess(studentId) {
    logEvent(`Student ${studentId} arrived`, 'system');
    
    highlightLine('student', 'acquire-mutex');
    await mutex.wait();
    
    highlightLine('student', 'check-chairs');
    if (waitingStudents < numChairs) {
        // Seat student in queue (FIFO)
        waitingQueue.push(studentId);
        
        waitingStudents++;
        renderChairs();
        logEvent(`Student ${studentId} is waiting`, 'wait');
        logEvent(`Waiting chairs occupied: ${waitingQueue.length}`, 'wait');
        
        highlightLine('student', 'increment-waiting');
        
        // Notify TA
        highlightLine('student', 'signal-student');
        sem_students.signal();
        
        // Release mutex
        highlightLine('student', 'release-mutex');
        mutex.signal();
        
        // Wait for TA response
        highlightLine('student', 'wait-ta');
        await sem_ta.wait();
        
        // Receive help
        highlightLine('student', 'get-help');
        logEvent(`Student ${studentId} is getting help`, 'help');
        
        // Student waits while TA completes help
        await delay(helpDurationBase);
        
        highlightLine('student', 'leave');
        
    } else {
        // No chairs available - Balking
        stats.balkedCount++;
        updateStatsUI();
        flashWorkspace('viz-area', 'pulse-red');
        triggerBalkAnimation();
        logEvent("No chair available", 'balk');
        logEvent(`Student ${studentId} leaves and returns later`, 'balk');
        
        highlightLine('student', 'balk');
        mutex.signal();
        
        highlightLine('student', 'leave');
    }
}

// --- Spawn Controls ---
function spawnStudent() {
    if (isSimulationPaused) return;
    
    const id = nextStudentId++;
    stats.totalArrivals++;
    updateStatsUI();
    
    studentProcess(id);
}

// Set up automatic student spawning
function toggleAutoSpawn(enabled) {
    if (autoSpawnIntervalId) {
        clearInterval(autoSpawnIntervalId);
        autoSpawnIntervalId = null;
    }
    
    if (enabled) {
        const intervalTime = parseFloat(document.getElementById('arrival-rate').value) * 1000;
        autoSpawnIntervalId = setInterval(() => {
            if (!isSimulationPaused) {
                spawnStudent();
            }
        }, intervalTime);
        logEvent(`Auto-spawn enabled (Arrival interval: ${(intervalTime/1000).toFixed(1)}s)`, 'system');
    } else {
        logEvent(`Auto-spawn disabled.`, 'system');
    }
}

// --- Control Handlers ---
function initControls() {
    // Spawn Student Button
    document.getElementById('btn-spawn').addEventListener('click', () => {
        spawnStudent();
    });
    
    // Auto Spawn Switch
    const autoSwitch = document.getElementById('auto-spawn-toggle');
    autoSwitch.addEventListener('change', (e) => {
        toggleAutoSpawn(e.target.checked);
    });
    
    // Arrival Rate Slider
    const arrivalSlider = document.getElementById('arrival-rate');
    const arrivalVal = document.getElementById('arrival-val');
    arrivalSlider.addEventListener('input', (e) => {
        arrivalVal.innerText = `${e.target.value}s`;
        if (autoSwitch.checked) {
            toggleAutoSpawn(true); // Restart interval with new time
        }
    });
    
    // Help Duration Slider
    const helpSlider = document.getElementById('help-duration');
    const helpVal = document.getElementById('help-val');
    helpSlider.addEventListener('input', (e) => {
        helpDurationBase = parseInt(e.target.value);
        helpVal.innerText = `${(helpDurationBase/1000).toFixed(1)}s`;
    });
    
    // Speed Slider
    const speedSlider = document.getElementById('sim-speed');
    const speedVal = document.getElementById('speed-val');
    speedSlider.addEventListener('input', (e) => {
        simSpeed = parseFloat(e.target.value);
        speedVal.innerText = `${simSpeed.toFixed(1)}x`;
    });
    
    // Chairs Count Selector
    const chairsInput = document.getElementById('chairs-count');
    chairsInput.addEventListener('change', (e) => {
        const newVal = parseInt(e.target.value);
        if (newVal >= 1 && newVal <= 10) {
            if (waitingStudents > 0) {
                alert("Cannot change chair count while students are waiting. Please reset the simulator.");
                chairsInput.value = numChairs;
                return;
            }
            numChairs = newVal;
            waitingQueue = [];
            renderChairs();
            logEvent(`Number of waiting chairs set to ${numChairs}.`, 'system');
        }
    });
    
    // Pause / Play Button
    const btnPause = document.getElementById('btn-pause');
    btnPause.addEventListener('click', () => {
        isSimulationPaused = !isSimulationPaused;
        if (isSimulationPaused) {
            btnPause.innerHTML = '▶️ Resume';
            btnPause.classList.add('btn-secondary');
            btnPause.classList.remove('btn-primary');
            logEvent('Simulation paused.', 'system');
        } else {
            btnPause.innerHTML = '⏸️ Pause';
            btnPause.classList.add('btn-primary');
            btnPause.classList.remove('btn-secondary');
            logEvent('Simulation resumed.', 'system');
        }
    });
    
    // Reset Button
    document.getElementById('btn-reset').addEventListener('click', () => {
        resetSimulation();
    });
    
    // Code tabs switching
    const tabTa = document.getElementById('tab-ta');
    const tabStudent = document.getElementById('tab-student');
    const codeTa = document.getElementById('ta-code');
    const codeStudent = document.getElementById('student-code');
    
    tabTa.addEventListener('click', () => {
        tabTa.classList.add('active');
        tabStudent.classList.remove('active');
        codeTa.style.display = 'block';
        codeStudent.style.display = 'none';
    });
    
    tabStudent.addEventListener('click', () => {
        tabStudent.classList.add('active');
        tabTa.classList.remove('active');
        codeStudent.style.display = 'block';
        codeTa.style.display = 'none';
    });
}

function resetSimulation() {
    // Stop auto-spawn
    document.getElementById('auto-spawn-toggle').checked = false;
    toggleAutoSpawn(false);
    
    // Reset state variables
    waitingStudents = 0;
    nextStudentId = 1;
    waitingQueue = [];
    
    // Clear semaphores
    sem_students.clear();
    sem_students.value = 0;
    sem_ta.clear();
    sem_ta.value = 0;
    mutex.clear();
    mutex.value = 1;
    
    // Reset Stats
    stats.totalArrivals = 0;
    stats.helpedCount = 0;
    stats.balkedCount = 0;
    stats.sleepingTime = 0;
    stats.activeTime = 0;
    lastStateChangeTime = Date.now();
    taState = 'SLEEPING';
    
    // Update UI
    updateStatsUI();
    renderChairs();
    updateTaVisuals('SLEEPING');
    
    // Clear logs console
    document.getElementById('log-console').innerHTML = '';
    
    // Clear code highlights
    highlightLine('ta', null);
    highlightLine('student', null);
    
    // Resume simulation if paused
    isSimulationPaused = false;
    const btnPause = document.getElementById('btn-pause');
    btnPause.innerHTML = '⏸️ Pause';
    btnPause.className = 'btn btn-primary';
    
    logEvent("TA is sleeping...", 'sleep');
}

// Periodic update of utilization stat even if no events happen
setInterval(() => {
    if (!isSimulationPaused && simulationRunning) {
        updateTaStateTime(taState);
        updateStatsUI();
    }
}, 1000);

// --- Initialization ---
window.onload = () => {
    initControls();
    renderChairs();
    taProcess();
};
