// Pure analytics aggregation and chart series (no gi:// imports).

export const PERIODS = ['24h', '7d', '30d', 'all'];

const HOUR_MS = 3600000;
const DAY_MS = 86400000;

function emptyTotals() {
    return {
        requests: 0,
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        tokens: 0,
        cacheRate: null,
        cost: 0,
        costState: 'empty',
        unpricedRequests: 0,
        savings: null,
    };
}

function rowTokens(row) {
    return row[4] + row[5] + row[6] + row[7];
}

function rowCostState(row, tokens) {
    if (tokens === 0)
        return 'empty';
    if (row[8] === 0)
        return 'none';
    if (row[9] > 0)
        return 'partial';
    return 'priced';
}

function aggregate(rows) {
    const totals = emptyTotals();
    let cachedPromptCost = 0;
    let noCacheCost = 0;
    let hasRow = false;
    let allNone = true;
    let anyIncomplete = false;

    for (const row of rows) {
        const tokens = rowTokens(row);
        const rowState = rowCostState(row, tokens);
        totals.requests += row[3];
        totals.input += row[4];
        totals.output += row[5];
        totals.cacheRead += row[6];
        totals.cacheWrite += row[7];
        totals.tokens += tokens;
        totals.cost += row[8];
        cachedPromptCost += row[10];
        noCacheCost += row[11];

        if (rowState === 'none')
            totals.unpricedRequests += row[3];
        else if (rowState === 'partial')
            totals.unpricedRequests += row[9];

        if (rowState === 'empty')
            continue;
        hasRow = true;
        if (rowState === 'none') {
            anyIncomplete = true;
        } else {
            allNone = false;
            if (rowState === 'partial')
                anyIncomplete = true;
        }
    }

    totals.cacheRate = totals.input + totals.cacheRead > 0
        ? totals.cacheRead / (totals.input + totals.cacheRead)
        : null;
    totals.costState = !hasRow ? 'empty' : allNone ? 'none' : anyIncomplete ? 'partial' : 'priced';
    totals.savings = noCacheCost > 0 ? noCacheCost - cachedPromptCost : null;
    return totals;
}

function sortByTokens(items) {
    items.sort((a, b) => b.tokens - a.tokens);
    return items;
}

export function summarize(snapshot, period) {
    const rows = (snapshot?.rows ?? []).filter(row => row[0] === period);
    const total = aggregate(rows);
    const totalTokens = total.tokens;

    const byProvider = new Map();
    for (const row of rows) {
        const provider = row[1];
        let entry = byProvider.get(provider);
        if (!entry) {
            entry = [];
            byProvider.set(provider, entry);
        }
        entry.push(row);
    }

    const providers = [];
    for (const [provider, providerRows] of byProvider) {
        const providerTotals = aggregate(providerRows);
        const byModel = new Map();
        for (const row of providerRows) {
            const model = row[2];
            if (!byModel.has(model))
                byModel.set(model, []);
            byModel.get(model).push(row);
        }
        const models = [];
        for (const [model, modelRows] of byModel) {
            const modelTotals = aggregate(modelRows);
            models.push({
                ...modelTotals,
                model,
                share: totalTokens > 0 ? modelTotals.tokens / totalTokens : 0,
            });
        }
        sortByTokens(models);
        providers.push({
            ...providerTotals,
            provider,
            share: totalTokens > 0 ? providerTotals.tokens / totalTokens : 0,
            models,
        });
    }
    sortByTokens(providers);

    return {...total, providers};
}

function two(n) {
    return String(n).padStart(2, '0');
}

function localDateKey(date) {
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

function localMonthKey(date) {
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}`;
}

function dateToMap(entries) {
    const map = new Map();
    for (const [key, tokens] of entries ?? [])
        map.set(key, (map.get(key) ?? 0) + tokens);
    return map;
}

export function chartSeries(snapshot, period) {
    if (!snapshot || !PERIODS.includes(period))
        return [];
    const now = snapshot.now ?? Date.now();

    if (period === '24h') {
        const map = dateToMap(snapshot.hours);
        const lastHour = Math.floor(now / HOUR_MS) * HOUR_MS;
        const series = [];
        for (let i = 23; i >= 0; i--) {
            const key = lastHour - i * HOUR_MS;
            series.push({key, tokens: map.get(key) ?? 0});
        }
        return series;
    }

    if (period === '7d' || period === '30d') {
        const map = dateToMap(snapshot.days);
        const days = period === '7d' ? 7 : 30;
        const end = new Date(now);
        end.setHours(12, 0, 0, 0);
        const series = [];
        for (let i = days - 1; i >= 0; i--) {
            const day = new Date(end.getFullYear(), end.getMonth(), end.getDate() - i, 12);
            const key = localDateKey(day);
            series.push({key, tokens: map.get(key) ?? 0});
        }
        return series;
    }

    // all: from the first month with data to the current month, at most 12 months.
    const entries = snapshot.months ?? [];
    if (entries.length === 0)
        return [];
    const map = dateToMap(entries);
    const keys = [...map.keys()].filter(key => /^\d{4}-\d{2}$/.test(key)).sort();
    if (keys.length === 0)
        return [];
    const current = new Date(now);
    const currentKey = localMonthKey(current);
    const [firstYear, firstMonth] = keys[0].split('-').map(Number);
    const [endYear, endMonth] = currentKey.split('-').map(Number);
    let months = (endYear - firstYear) * 12 + (endMonth - firstMonth) + 1;
    if (months < 1)
        months = 1;
    if (months > 12)
        months = 12;
    const series = [];
    for (let i = months - 1; i >= 0; i--) {
        const date = new Date(endYear, endMonth - 1 - i, 1, 12);
        const key = localMonthKey(date);
        series.push({key, tokens: map.get(key) ?? 0});
    }
    return series;
}
