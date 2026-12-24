// Runs the omp CLI asynchronously (argv only, never a shell).

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import {decodeSnapshot, snapshotSql} from './analyticsQuery.js';

const ANSI_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

function stripAnsi(text) {
    return (text ?? '').replace(ANSI_RE, '');
}

function makeError(message, code) {
    const error = new Error(message);
    error.code = code;
    return error;
}

function isExecutable(path) {
    return GLib.file_test(path, GLib.FileTest.IS_EXECUTABLE) &&
        !GLib.file_test(path, GLib.FileTest.IS_DIR);
}

function expandHome(path) {
    if (path === '~')
        return GLib.get_home_dir();
    if (path.startsWith('~/'))
        return GLib.build_filenamev([GLib.get_home_dir(), path.slice(2)]);
    return path;
}

export function resolveOmp(configuredPath) {
    const configured = (configuredPath ?? '').trim();
    if (configured) {
        const expanded = expandHome(configured);
        if (isExecutable(expanded))
            return expanded;
        throw makeError(`omp not executable: ${expanded}`, 'not-found');
    }

    const candidates = [];
    const fromPath = GLib.find_program_in_path('omp');
    if (fromPath)
        candidates.push(fromPath);
    const home = GLib.get_home_dir();
    candidates.push(GLib.build_filenamev([home, '.local', 'bin', 'omp']));
    candidates.push(GLib.build_filenamev([home, '.bun', 'bin', 'omp']));
    for (const candidate of candidates) {
        if (isExecutable(candidate))
            return candidate;
    }
    throw makeError('omp not found', 'not-found');
}

function run(argv, {timeoutSeconds = 0, cancellable = null} = {}) {
    return new Promise((resolve, reject) => {
        let launcher;
        let proc;
        try {
            launcher = new Gio.SubprocessLauncher({
                flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
            });
            launcher.set_cwd(GLib.get_home_dir());
            launcher.setenv('NO_COLOR', '1', true);
            launcher.setenv('TERM', 'dumb', true);
            const path = GLib.getenv('PATH') ?? '/usr/local/bin:/usr/bin:/bin';
            const ompDir = GLib.path_get_dirname(argv[0]);
            launcher.setenv('PATH', `${ompDir}:${path}`, true);
            proc = launcher.spawnv(argv);
        } catch (e) {
            reject(e);
            return;
        }

        let timedOut = false;
        let timerId = 0;
        if (timeoutSeconds > 0) {
            timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeoutSeconds, () => {
                timerId = 0;
                timedOut = true;
                proc.force_exit();
                return GLib.SOURCE_REMOVE;
            });
        }

        let cancelId = 0;
        if (cancellable) {
            if (cancellable.is_cancelled())
                proc.force_exit();
            else
                cancelId = cancellable.connect(() => proc.force_exit());
        }

        proc.communicate_utf8_async(null, cancellable, (p, res) => {
            if (timerId) {
                GLib.source_remove(timerId);
                timerId = 0;
            }
            if (cancelId) {
                cancellable.disconnect(cancelId);
                cancelId = 0;
            }
            try {
                const [, stdout, stderr] = p.communicate_utf8_finish(res);
                if (timedOut) {
                    reject(makeError('omp timed out', 'timeout'));
                    return;
                }
                resolve({
                    ok: p.get_if_exited() && p.get_exit_status() === 0,
                    stdout: stripAnsi(stdout),
                    stderr: stripAnsi(stderr),
                });
            } catch (e) {
                if (timedOut) {
                    reject(makeError('omp timed out', 'timeout'));
                    return;
                }
                reject(e);
            }
        });
    });
}

function parseJson(stdout) {
    try {
        const parsed = JSON.parse(stdout);
        if (parsed && typeof parsed === 'object')
            return parsed;
    } catch {
        // handled below
    }
    throw makeError('invalid JSON from omp', 'bad-json');
}

function failure(result, fallback) {
    const detail = (result.stderr || result.stdout || '').trim() || fallback;
    return makeError(detail, 'omp-failed');
}

export function statsDbPath() {
    const xdgDataHome = GLib.getenv('XDG_DATA_HOME');
    if (xdgDataHome) {
        const dir = GLib.build_filenamev([xdgDataHome, 'omp']);
        if (GLib.file_test(dir, GLib.FileTest.IS_DIR))
            return GLib.build_filenamev([dir, 'stats.db']);
    }
    const configDir = GLib.getenv('PI_CONFIG_DIR') || '.omp';
    return GLib.build_filenamev([GLib.get_home_dir(), configDir, 'stats.db']);
}

export async function syncStats(configuredPath, cancellable = null) {
    const omp = resolveOmp(configuredPath);
    const result = await run([omp, 'stats', '--json'], {timeoutSeconds: 120, cancellable});
    if (!result.ok)
        throw failure(result, 'omp stats failed');
}

export async function readStats(configuredPath, dbPath, cancellable = null) {
    const omp = resolveOmp(configuredPath);
    const sql = snapshotSql(Date.now());
    const target = `${dbPath}?q=${encodeURIComponent(sql)}`;
    const result = await run([omp, 'read', target], {timeoutSeconds: 30, cancellable});
    if (!result.ok) {
        const text = `${result.stderr ?? ''}\n${result.stdout ?? ''}`;
        if (/no such (table|column)|syntax error/i.test(text))
            throw makeError(text.trim() || 'unsupported statistics format', 'stats-unsupported');
        throw failure(result, 'omp read failed');
    }
    return decodeSnapshot(result.stdout);
}

export async function fetchUsage(configuredPath, cancellable = null) {
    const omp = resolveOmp(configuredPath);
    const result = await run([omp, 'usage', '--json'], {timeoutSeconds: 45, cancellable});
    if (!result.ok)
        throw failure(result, 'omp usage failed');
    const data = parseJson(result.stdout);
    if (!Array.isArray(data.reports))
        throw makeError('usage output has no reports', 'bad-json');
    return data;
}

export async function invalidate(configuredPath, cancellable = null) {
    const omp = resolveOmp(configuredPath);
    return run([omp, 'usage', 'invalidate'], {timeoutSeconds: 15, cancellable});
}

export async function listResets(configuredPath, provider, cancellable = null) {
    const omp = resolveOmp(configuredPath);
    const result = await run([omp, 'usage', 'reset', '--json', '-p', provider],
        {timeoutSeconds: 30, cancellable});
    if (!result.ok)
        throw failure(result, 'omp usage reset failed');
    const data = parseJson(result.stdout);
    if (!Array.isArray(data.accounts))
        throw makeError('reset output has no accounts', 'bad-json');
    return data;
}

// No timeout and no cancellable: killing a spend in flight would leave its outcome
// unknown. omp applies its own timeouts and fencing.
export async function redeem(configuredPath, provider, credentialId, creditId) {
    const omp = resolveOmp(configuredPath);
    const target = `${provider}/${credentialId}:${creditId}`;
    const result = await run([omp, 'usage', 'reset', target]);
    const text = (result.ok ? result.stdout : (result.stderr || result.stdout)).trim();
    return {ok: result.ok, message: text};
}
