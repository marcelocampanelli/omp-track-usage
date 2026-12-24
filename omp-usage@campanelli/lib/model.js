// Pure data logic for OMP Usage: no gi:// imports, so it runs under plain gjs.

const HOUR_MS = 3600000;
const DAY_MS = 86400000;
const EXPIRY_HORIZON_MS = 24 * HOUR_MS;

const PROVIDER_NAMES = {
    'anthropic': 'Anthropic',
    'openai-codex': 'OpenAI Codex',
    'opencode-go': 'OpenCode Go',
    'stencil': 'omp pass',
};

const SHORT_NAMES = {
    'anthropic': 'Claude',
    'openai-codex': 'Codex',
    'opencode-go': 'Go',
    'stencil': 'omp',
};

export function providerName(id) {
    return PROVIDER_NAMES[id] ?? id;
}

export function shortName(id) {
    return SHORT_NAMES[id] ?? id;
}

export function accountLabel(obj) {
    if (!obj || typeof obj !== 'object')
        return null;
    return obj.email ?? obj.accountId ?? obj.projectId ?? null;
}

// Display name for an account. With hidden=true the fallback is always used so
// no identifier leaks into the pop-up, dialogs or notifications.
export function accountName(obj, {hidden = false, fallback = null} = {}) {
    if (hidden)
        return fallback;
    if (!obj || typeof obj !== 'object')
        return fallback;
    return obj.email ?? obj.accountId ?? obj.projectId ?? fallback;
}

function clampFraction(v) {
    return Math.max(0, Math.min(1, v));
}

export function usedFraction(amount) {
    if (!amount || typeof amount !== 'object')
        return null;
    if (typeof amount.usedFraction === 'number' && Number.isFinite(amount.usedFraction))
        return clampFraction(amount.usedFraction);
    if (typeof amount.used === 'number' && Number.isFinite(amount.used) &&
        typeof amount.limit === 'number' && Number.isFinite(amount.limit) && amount.limit > 0)
        return clampFraction(amount.used / amount.limit);
    if (amount.unit === 'percent' &&
        typeof amount.used === 'number' && Number.isFinite(amount.used))
        return clampFraction(amount.used / 100);
    if (typeof amount.remainingFraction === 'number' && Number.isFinite(amount.remainingFraction))
        return clampFraction(1 - amount.remainingFraction);
    return null;
}

export function severityFor(fraction, status) {
    if (status === 'exhausted')
        return 'critical';
    if (fraction === null)
        return 'unknown';
    if (fraction >= 0.95)
        return 'critical';
    if (status === 'warning' || fraction >= 0.80)
        return 'warning';
    return 'ok';
}

export function severity(limit) {
    return severityFor(usedFraction(limit?.amount), limit?.status);
}

function limitWindowId(limit) {
    return limit?.window?.id ?? limit?.scope?.windowId ?? null;
}

// Picks the limits that represent an account's overall quota: shared limits that
// are not per-model, falling back to every limit.
function panelCandidates(limits) {
    const shared = limits.filter(l => l?.scope?.shared === true &&
        l.scope.modelId === undefined &&
        l.scope.sharedGroup === undefined &&
        l.scope.tier === undefined);
    return shared.length > 0 ? shared : limits;
}

function pickPanelLimit(limits) {
    const candidates = panelCandidates(limits);
    if (candidates.length === 0)
        return null;

    const fiveHour = candidates.find(l => limitWindowId(l) === '5h');
    if (fiveHour)
        return fiveHour;

    let best = null;
    let bestDuration = Infinity;
    for (const l of candidates) {
        const duration = typeof l?.window?.durationMs === 'number' && Number.isFinite(l.window.durationMs)
            ? l.window.durationMs : Infinity;
        if (best === null || duration < bestDuration) {
            best = l;
            bestDuration = duration;
        }
    }
    return best;
}

// One entry per provider in report order: {provider, fraction, severity}.
export function panelEntries(data) {
    const order = [];
    const byProvider = new Map();
    for (const report of data?.reports ?? []) {
        const limits = report?.limits ?? [];
        if (limits.length === 0)
            continue;
        const provider = report.provider;
        if (!byProvider.has(provider)) {
            byProvider.set(provider, {
                provider,
                windowId: null,
                fraction: null,
                severity: 'unknown',
            });
            order.push(provider);
        }
        const entry = byProvider.get(provider);
        const chosen = pickPanelLimit(limits);
        if (!chosen)
            continue;
        const chosenWindowId = limitWindowId(chosen);
        if (entry.windowId === null)
            entry.windowId = chosenWindowId;

        // Only the selected window (5h, or the shortest) feeds the panel;
        // per-model and other windows are ignored. Multiple accounts keep the max.
        let group = panelCandidates(limits).filter(l => limitWindowId(l) === entry.windowId);
        if (group.length === 0) {
            if (chosenWindowId !== entry.windowId)
                continue;
            group = [chosen];
        }
        for (const limit of group) {
            const fraction = usedFraction(limit?.amount);
            if (fraction === null)
                continue;
            if (entry.fraction === null || fraction > entry.fraction) {
                entry.fraction = fraction;
                entry.severity = severityFor(fraction, limit?.status);
            }
        }
    }
    return order.map(p => {
        const entry = byProvider.get(p);
        return {provider: entry.provider, fraction: entry.fraction, severity: entry.severity};
    });
}

export function formatDuration(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0)
        return '0s';

    const units = [
        [DAY_MS, 'd'],
        [HOUR_MS, 'h'],
        [60000, 'm'],
        [1000, 's'],
    ];
    let rest = Math.floor(ms / 1000) * 1000;
    const parts = [];
    for (const [size, suffix] of units) {
        const count = Math.floor(rest / size);
        if (count > 0) {
            parts.push(`${count}${suffix}`);
            rest -= count * size;
            if (parts.length === 2)
                break;
        }
    }
    return parts.length > 0 ? parts.join('') : '0s';
}

export function formatAmount(amount) {
    if (!amount || typeof amount !== 'object')
        return '';
    const unit = amount.unit;
    if (!unit || unit === 'percent' || unit === 'unknown')
        return '';
    if (typeof amount.used !== 'number' || !Number.isFinite(amount.used))
        return '';
    const hasLimit = typeof amount.limit === 'number' && Number.isFinite(amount.limit);
    if (unit === 'usd')
        return hasLimit ? `$${amount.used} / $${amount.limit}` : `$${amount.used}`;
    return hasLimit ? `${amount.used} / ${amount.limit} ${unit}` : `${amount.used} ${unit}`;
}

function parseTime(value) {
    if (typeof value === 'number' && Number.isFinite(value))
        return value;
    if (typeof value === 'string') {
        const ms = Date.parse(value);
        return Number.isFinite(ms) ? ms : null;
    }
    return null;
}

export function activeCredits(report, now = Date.now()) {
    const credits = (report?.resetCredits?.credits ?? []).filter(credit => {
        if (!credit)
            return false;
        if (credit.status === 'redeemed' || credit.status === 'expired')
            return false;
        if (credit.remainingCount === 0)
            return false;
        const expires = parseTime(credit.expiresAt);
        if (expires !== null && expires <= now)
            return false;
        return true;
    });
    return credits.sort((a, b) => {
        const ea = parseTime(a.expiresAt);
        const eb = parseTime(b.expiresAt);
        if (ea === eb)
            return 0;
        if (ea === null)
            return 1;
        if (eb === null)
            return -1;
        return ea - eb;
    });
}

export function canRedeem(report) {
    if (!report || report.metadata?.credentialId === undefined || report.metadata?.credentialId === null)
        return false;
    const rc = report.resetCredits;
    if (!rc)
        return false;
    return (rc.redeemableCount ?? rc.availableCount ?? 0) > 0;
}

function creditUsable(credit, now) {
    if (!credit || !credit.id)
        return false;
    if (credit.usable === false)
        return false;
    if (credit.status !== undefined && credit.status !== 'available')
        return false;
    if (credit.remainingCount === 0)
        return false;
    const expires = parseTime(credit.expiresAt);
    if (expires !== null && expires <= now)
        return false;
    return true;
}

// Picks the credit to spend for an account entry from `omp usage reset --json`.
export function pickCredit(account, now = Date.now()) {
    if (!account || account.error)
        return null;
    if ((account.redeemableCount ?? 0) < 1)
        return null;

    const credits = account.credits ?? [];
    if (account.nextCreditId) {
        const offered = credits.find(c => c.id === account.nextCreditId);
        return offered && creditUsable(offered, now) ? offered : null;
    }

    if (account.provider === 'anthropic')
        return null;

    const usable = credits.filter(c => creditUsable(c, now));
    if (usable.length === 0)
        return null;
    usable.sort((a, b) => {
        const ea = parseTime(a.expiresAt);
        const eb = parseTime(b.expiresAt);
        if (ea === eb)
            return 0;
        if (ea === null)
            return 1;
        if (eb === null)
            return -1;
        return ea - eb;
    });
    return usable[0];
}

function alertLevel(fraction) {
    if (fraction >= 0.95)
        return 95;
    if (fraction >= 0.80)
        return 80;
    return 0;
}

export function usageAlerts(data, previous = {}) {
    const state = {...previous};
    const alerts = [];
    for (const report of data?.reports ?? []) {
        const provider = report.provider;
        const metadata = report.metadata ?? {};
        const credentialId = metadata.credentialId ?? '';
        for (const limit of report.limits ?? []) {
            const fraction = usedFraction(limit?.amount);
            if (fraction === null)
                continue;
            const level = alertLevel(fraction);
            const key = `${provider}|${credentialId}|${limit.id}`;
            const prev = typeof previous[key] === 'number' ? previous[key] : 0;
            state[key] = level;
            if (level > prev) {
                alerts.push({
                    key,
                    level,
                    provider,
                    credentialId,
                    account: metadata.email ?? metadata.accountId ?? null,
                    metadata,
                    limitId: limit.id,
                    label: limit.label ?? limit.id,
                    windowId: limitWindowId(limit),
                    fraction,
                    status: fraction >= 1 || limit.status === 'exhausted' ? 'exhausted' : (limit.status ?? 'ok'),
                    resetsAt: parseTime(limit.window?.resetsAt),
                    creditId: metadata.credentialId ?? null,
                });
            }
        }
    }
    return {alerts, state};
}

export function expiryAlerts(data, previous = {}, now = Date.now()) {
    const state = {...previous};
    for (const key of Object.keys(state)) {
        if (typeof state[key] === 'number' && state[key] <= now)
            delete state[key];
    }

    const alerts = [];
    for (const report of data?.reports ?? []) {
        const provider = report.provider;
        const metadata = report.metadata ?? {};
        const credentialId = metadata.credentialId ?? '';
        for (const credit of report.resetCredits?.credits ?? []) {
            if (!credit || credit.status === 'redeemed' || credit.status === 'expired')
                continue;
            if (credit.remainingCount === 0)
                continue;
            const expires = parseTime(credit.expiresAt);
            if (expires === null || expires <= now)
                continue;
            const key = `${provider}|${credentialId}|${credit.id ?? credit.expiresAt}`;
            if (previous[key] !== undefined)
                continue;
            if (expires - now > EXPIRY_HORIZON_MS)
                continue;
            state[key] = expires;
            alerts.push({
                key,
                provider,
                credentialId,
                account: metadata.email ?? metadata.accountId ?? null,
                metadata,
                creditId: credit.id ?? null,
                title: credit.title ?? null,
                expiresAt: expires,
                leftMs: expires - now,
            });
        }
    }
    return {alerts, state};
}

const WEEKDAYS = {
    en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    pt_BR: ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'],
};

function two(n) {
    return String(n).padStart(2, '0');
}

// Local 24h time: "HH:MM" today, "Weekday HH:MM" within 7 days, else "DD/MM HH:MM".
export function formatDate(ms, now = Date.now(), lang = 'en') {
    if (typeof ms !== 'number' || !Number.isFinite(ms))
        return '';
    const date = new Date(ms);
    const today = new Date(now);
    const time = `${two(date.getHours())}:${two(date.getMinutes())}`;
    const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((startOfDay(date) - startOfDay(today)) / DAY_MS);
    if (days === 0)
        return time;
    if (days > 0 && days < 7) {
        const names = WEEKDAYS[lang] ?? WEEKDAYS.en;
        return `${names[date.getDay()]} ${time}`;
    }
    return `${two(date.getDate())}/${two(date.getMonth() + 1)} ${time}`;
}

export function parseNotifiedState(raw) {
    try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
            return {
                usage: parsed.usage && typeof parsed.usage === 'object' ? parsed.usage : {},
                expiry: parsed.expiry && typeof parsed.expiry === 'object' ? parsed.expiry : {},
            };
        }
    } catch {
        // fall through to empty state
    }
    return {usage: {}, expiry: {}};
}
