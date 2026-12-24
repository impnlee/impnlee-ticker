'use strict';

// The monitor process. It starts server.js as a child process (the worker) and
// starts it again when it crashes, exits, or stops answering. It also starts a
// new worker when the old one asks for a restart (control page or update).

const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

// Exit codes the server uses to talk to the monitor.
// 75: the server closed its port and asks for a new process (restart or update).
// 2: the settings are bad. A new process would stop again, so the monitor stops.
const RESTART_EXIT_CODE = 75;
const SETTINGS_EXIT_CODE = 2;

// The monitor asks the server for a health answer at this interval. After this
// many failed checks in a row, it stops the server and starts it again.
// The TICKER_MONITOR_* values are for local tests only.
const HEALTH_INTERVAL_MS = positiveNumber(process.env.TICKER_MONITOR_INTERVAL_MS, 10000);
const HEALTH_TIMEOUT_MS = positiveNumber(process.env.TICKER_MONITOR_TIMEOUT_MS, 4000);
const HEALTH_FAILS_TO_RESTART = positiveNumber(process.env.TICKER_MONITOR_FAILS, 3);
// A server that does not open its port in this time is hung.
const START_TIMEOUT_MS = 30000;
// A requested restart starts at once. A crash waits longer after each quick crash.
const RESTART_DELAY_MS = 300;
const FIRST_CRASH_DELAY_MS = 1000;
const MAX_CRASH_DELAY_MS = 15000;
// A server that ran this long has been stable. A later crash starts with the short delay.
const STABLE_UPTIME_MS = 60000;

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

// The address the monitor uses to reach a server bound to this address.
function connectHost(address) {
  if (!address || address === '0.0.0.0' || address === '::' || address === '0:0:0:0:0:0:0:0') return '127.0.0.1';
  return address;
}

function runSupervisor(serverFile) {
  const projectDir = path.dirname(serverFile);
  let child = null;
  let childStartedAt = 0;
  let knownPort = 0;
  let knownHost = '127.0.0.1';
  let healthFails = 0;
  let crashDelay = FIRST_CRASH_DELAY_MS;
  let startTimer = null;
  let killing = false;
  let stopped = false;

  console.log('[ticker] monitor: starting the server. It starts again if it stops or stops answering.');

  function killWorker(worker) {
    if (!worker || child !== worker || killing) return;
    killing = true;
    try {
      worker.kill();
    } catch {
      // The process has already gone.
    }
    // A process that does not end on the first signal gets a hard stop.
    setTimeout(() => {
      if (child === worker && worker.exitCode === null) {
        try {
          worker.kill('SIGKILL');
        } catch {
          // The process has already gone.
        }
      }
    }, 3000).unref();
  }

  function onChildExit(worker, code, signal) {
    if (child !== worker) return;
    child = null;
    killing = false;
    healthFails = 0;
    const oldPort = knownPort;
    knownPort = 0;
    if (startTimer) {
      clearTimeout(startTimer);
      startTimer = null;
    }
    if (stopped) return;

    if (code === SETTINGS_EXIT_CODE) {
      console.error('[ticker] monitor: the server stopped because of a settings problem. Fix the settings, then start the ticker again.');
      process.exit(SETTINGS_EXIT_CODE);
    }

    let delay;
    if (code === RESTART_EXIT_CODE) {
      // A restart keeps the port the server had, also after a fallback port.
      delay = RESTART_DELAY_MS;
      console.log(`[ticker] monitor: starting the server again on port ${oldPort || '(default)'}.`);
    } else {
      if (Date.now() - childStartedAt > STABLE_UPTIME_MS) crashDelay = FIRST_CRASH_DELAY_MS;
      delay = crashDelay;
      crashDelay = Math.min(crashDelay * 2, MAX_CRASH_DELAY_MS);
      const how = signal ? `signal ${signal}` : `code ${code}`;
      const wait = delay >= 1000 ? `${delay / 1000} ${delay === 1000 ? 'second' : 'seconds'}` : `${delay} ms`;
      console.error(`[ticker] monitor: the server stopped (${how}). Starting it again in ${wait}.`);
    }

    // This timer must stay active: between two workers it is all that keeps
    // the monitor process alive.
    setTimeout(() => {
      if (!stopped) startChild(oldPort);
    }, delay);
  }

  function startChild(port) {
    killing = false;
    healthFails = 0;
    childStartedAt = Date.now();
    knownPort = 0;
    const env = { ...process.env, TICKER_WORKER: '1' };
    if (port) {
      env.PORT = String(port);
      // A restart must use the same port. Do not fall back to another one.
      env.TICKER_RESTART = '1';
    }
    const worker = spawn(process.execPath, [serverFile], {
      cwd: projectDir,
      env,
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      windowsHide: true,
    });
    child = worker;

    if (startTimer) clearTimeout(startTimer);
    startTimer = setTimeout(() => {
      if (child !== worker || knownPort) return;
      console.error(`[ticker] monitor: the server did not open its port in ${START_TIMEOUT_MS / 1000} seconds. Restarting it.`);
      killWorker(worker);
    }, START_TIMEOUT_MS);
    startTimer.unref();

    worker.on('message', (message) => {
      if (!message || child !== worker) return;
      if (message.type === 'listening') {
        knownPort = positiveNumber(message.port, 0);
        knownHost = connectHost(message.address);
        healthFails = 0;
        if (startTimer) {
          clearTimeout(startTimer);
          startTimer = null;
        }
      }
    });
    worker.once('error', (error) => {
      console.error(`[ticker] monitor: server process error: ${error.message}`);
      // A failed spawn may never send an exit event. Treat it as an exit.
      if (child === worker && worker.pid === undefined) onChildExit(worker, 1, null);
    });
    worker.once('exit', (code, signal) => onChildExit(worker, code, signal));
  }

  // One failed health check. After enough failures, the server is hung: it
  // cannot recover, so the monitor stops it and starts a new one.
  function failedCheck(worker, port) {
    if (child !== worker || killing) return;
    healthFails += 1;
    if (healthFails >= HEALTH_FAILS_TO_RESTART) {
      console.error(`[ticker] monitor: the server did not answer ${healthFails} health checks on port ${port}. Restarting it.`);
      killWorker(worker);
    }
  }

  // Ask the server for /api/health.
  function checkHealth() {
    const worker = child;
    const port = knownPort;
    if (!worker || !port || killing) return;
    let settled = false;
    const request = http.get(
      { host: knownHost, port, path: '/api/health', timeout: HEALTH_TIMEOUT_MS, headers: { connection: 'close' } },
      (response) => {
        response.resume();
        if (settled) return;
        settled = true;
        if (response.statusCode === 200) {
          if (child === worker && !killing) healthFails = 0;
        } else {
          failedCheck(worker, port);
        }
      },
    );
    request.on('timeout', () => {
      request.destroy(new Error('health check timed out'));
    });
    request.on('error', () => {
      if (settled) return;
      settled = true;
      failedCheck(worker, port);
    });
  }

  setInterval(checkHealth, HEALTH_INTERVAL_MS);

  // Ctrl+C or a stop signal stops both processes.
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      stopped = true;
      if (child) {
        try {
          child.kill();
        } catch {
          // The process has already gone.
        }
      }
      process.exit(0);
    });
  }

  startChild(0);
}

module.exports = { runSupervisor, RESTART_EXIT_CODE, SETTINGS_EXIT_CODE };
