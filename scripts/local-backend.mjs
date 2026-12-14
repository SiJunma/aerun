// Cross-platform local backend launcher (replaces scripts/local-backend.ps1,
// which was PowerShell-only and failed on macOS/Linux with `powershell: not found`).
//
// Usage:
//   node scripts/local-backend.mjs start [--no-build]   # build (unless --no-build), restart, wait for health
//   node scripts/local-backend.mjs stop                 # stop the running backend
//
// Behaviour (kept from the old .ps1):
//   - builds the backend into backend/.local-run/ (aerun.exe on Windows, aerun elsewhere)
//   - kills the previously running backend before starting a new one
//   - writes stdout/stderr to backend/.local-run/stdout.log and stderr.log
//   - waits for http://127.0.0.1:8090/api/aerun/health to answer {"status":"ok"}
//
// The backend only honours SIGINT/SIGTERM during its 15 s startup window
// (internal/platform/pocketbase/run.go reads the signal channel only there;
// after the window the signals are swallowed and the process keeps serving),
// so `stop` sends SIGTERM, waits briefly, then SIGKILLs. Use this command
// to stop the backend — Ctrl+C does not stop it once it is serving.
import { spawn, execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, openSync, closeSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const backendDir = join(repoRoot, 'backend');
const runDir = join(backendDir, '.local-run');
const exeName = process.platform === 'win32' ? 'aerun.exe' : 'aerun';
const exePath = join(runDir, exeName);
const pidPath = join(runDir, 'aerun.pid');
const outLog = join(runDir, 'stdout.log');
const errLog = join(runDir, 'stderr.log');
const healthUrl = 'http://127.0.0.1:8090/api/aerun/health';
const PORT = 8090;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(message) {
  console.error(message);
  process.exit(1);
}

function checkGo() {
  try {
    execFileSync('go', ['version'], { stdio: 'pipe' });
  } catch {
    fail(
      'Go was not found in PATH.\n' +
        'Install Go 1.27+ from https://go.dev/dl/ and make sure `go version` works in a new terminal, then run this command again.',
    );
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killPid(pid, label) {
  if (!isAlive(pid)) return false;
  // The backend ignores SIGINT/SIGTERM once it is serving, so SIGTERM is only
  // a courtesy: wait a couple of seconds, then SIGKILL.
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return false;
  }
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (!isAlive(pid)) {
      console.log(`Stopped ${label} (pid ${pid}).`);
      return true;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    return false;
  }
  console.log(`Stopped ${label} (pid ${pid}, SIGKILL — the backend ignores SIGTERM once serving).`);
  return true;
}

function pidsOnPort() {
  // Best effort: lsof on POSIX, netstat on Windows. Returns an array of pids.
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      execFile('netstat', ['-ano'], { windowsHide: true }, (_err, stdout) => {
        const pids = new Set();
        for (const line of String(stdout || '').split('\n')) {
          const m = line.match(/TCP\s+.*:8090\s+.*LISTENING\s+(\d+)/);
          if (m) pids.add(Number(m[1]));
        }
        resolve([...pids]);
      });
      return;
    }
    execFile('lsof', ['-ti', `:${PORT}`], (_err, stdout) => {
      const pids = String(stdout || '')
        .split('\n')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      if (pids.length > 0) {
        resolve(pids);
        return;
      }
      // No lsof (or nothing found): fall back to fuser. Its output is
      // "8090/tcp: <pid> ..." — only the numbers after the colon are pids.
      execFile('fuser', [`${PORT}/tcp`], (_err2, stdout2, stderr2) => {
        const out = String(stdout2 || '') + String(stderr2 || '');
        const afterColon = out.split(':').slice(1).join(' ');
        const found = [...afterColon.matchAll(/(\d+)/g)].map((m) => Number(m[1])).filter((n) => n > 0);
        resolve(found);
      });
    });
  });
}

async function stopRunning() {
  let stopped = false;
  if (existsSync(pidPath)) {
    const pid = Number(readFileSync(pidPath, 'utf8').trim());
    if (Number.isInteger(pid) && pid > 0) {
      stopped = killPid(pid, 'backend') || stopped;
    }
    rmSync(pidPath, { force: true });
  }
  // PID file missing or stale (e.g. started before PID files existed): fall back to the port.
  const pids = await pidsOnPort();
  for (const pid of pids) {
    if (pid === process.pid) continue;
    stopped = killPid(pid, `process on port ${PORT}`) || stopped;
  }
  return stopped;
}

async function waitForHealth(tries = 30) {
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(healthUrl, { signal: AbortSignal.timeout(5000) });
      const body = await res.json();
      if (body.status === 'ok') {
        console.log(`Healthy (try ${i}/${tries}): env=${body.environment ?? '?'}`);
        return true;
      }
    } catch {
      // Not up yet.
    }
    console.log(`  not yet (${i}/${tries})...`);
    await sleep(2000);
  }
  return false;
}

function printInstallerUrl(logOffset) {
  // On a fresh database the backend prints a one-time installer URL into its
  // stdout log; surface it here so the operator does not have to dig for it.
  // Only the bytes this run appended are searched: the log is append-only, and
  // an installer URL from an earlier run is already expired.
  try {
    const log = readFileSync(outLog, 'utf8').slice(logOffset);
    const m = log.match(/http:\/\/127\.0\.0\.1:8090\/_\/#\/pbinstall\/[A-Za-z0-9._-]+/);
    if (m) {
      console.log(`First-time setup URL (valid 30 minutes): ${m[0]}`);
      console.log('Open it in a browser to create the first superuser (forum administrator).');
    }
  } catch {
    // Log not readable yet — not fatal.
  }
}

async function start(noBuild) {
  checkGo();
  mkdirSync(runDir, { recursive: true });

  await stopRunning();

  if (!noBuild) {
    console.log(`Building ${exeName}...`);
    await new Promise((resolve, reject) => {
      const build = spawn('go', ['build', '-o', exePath, './cmd/aerun'], {
        cwd: backendDir,
        stdio: 'inherit',
      });
      build.on('error', reject);
      build.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`go build failed (exit ${code}).`))));
    });
    console.log('Build OK.');
  } else if (!existsSync(exePath)) {
    fail(`No ${exePath} — run without --no-build first.`);
  }

  console.log(`Starting ${exeName} (detached)...`);
  const logOffset = existsSync(outLog) ? readFileSync(outLog, 'utf8').length : 0;
  const outFd = openSync(outLog, 'a');
  const errFd = openSync(errLog, 'a');
  const child = spawn(exePath, [], {
    cwd: backendDir,
    detached: true,
    stdio: ['ignore', outFd, errFd],
    windowsHide: true,
  });
  closeSync(outFd);
  closeSync(errFd);
  child.unref();
  writeFileSync(pidPath, String(child.pid));
  console.log(`Backend pid ${child.pid}; logs: backend/.local-run/stdout.log and stderr.log`);

  console.log('Waiting for health...');
  const ok = await waitForHealth();
  if (!ok) {
    console.log('FAILED to become healthy. Tail of logs:');
    for (const log of [outLog, errLog]) {
      try {
        const lines = readFileSync(log, 'utf8').trim().split('\n').slice(-15);
        console.log(`--- ${log} ---`);
        console.log(lines.join('\n'));
      } catch {
        // Log missing.
      }
    }
    process.exit(1);
  }
  console.log(`Backend ready: ${healthUrl}`);
  printInstallerUrl(logOffset);
}

async function stop() {
  const stopped = await stopRunning();
  if (stopped) {
    console.log('Backend stopped.');
  } else {
    console.log('No running backend found.');
  }
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'start') {
  await start(rest.includes('--no-build'));
} else if (command === 'stop') {
  await stop();
} else {
  fail('Usage: node scripts/local-backend.mjs start [--no-build] | stop');
}
