// Pure number, token and USD formatting helpers (no gi:// imports).

const UNITS = ['', 'K', 'M', 'B', 'T'];

function locale(lang) {
    return String(lang ?? '').toLowerCase().startsWith('pt') ? 'pt-BR' : 'en-US';
}

export function formatTokens(n, compact, lang) {
    const value = Number(n) || 0;
    if (!compact)
        return new Intl.NumberFormat(locale(lang)).format(Math.round(value));

    const sign = value < 0 ? '-' : '';
    const abs = Math.abs(value);
    if (abs < 1000)
        return `${sign}${Math.round(abs)}`;

    let index = 0;
    let scaled = abs;
    while (scaled >= 1000 && index < UNITS.length - 1) {
        scaled /= 1000;
        index++;
    }

    if (scaled >= 100) {
        let rounded = Math.round(scaled);
        if (rounded >= 1000 && index < UNITS.length - 1) {
            index++;
            scaled = abs / Math.pow(1000, index);
            const promoted = Math.round(scaled * 10) / 10;
            return `${sign}${String(promoted).replace(/\.0$/, '')}${UNITS[index]}`;
        }
        return `${sign}${rounded}${UNITS[index]}`;
    }

    const oneDecimal = Math.round(scaled * 10) / 10;
    return `${sign}${String(oneDecimal).replace(/\.0$/, '')}${UNITS[index]}`;
}

export function formatUsd(value, lang) {
    const number = Number(value);
    if (!Number.isFinite(number))
        return '—';
    const formatter = new Intl.NumberFormat(locale(lang), {
        style: 'currency',
        currency: 'USD',
    });
    const clean = text => text.replace(/[\u00a0\u202f]/g, ' ');
    if (number > 0 && number < 0.01)
        return `< ${clean(formatter.format(0.01))}`;
    return clean(formatter.format(number));
}

export function formatCost(totals, lang) {
    const state = totals?.costState;
    if (state === 'none' || state === 'empty')
        return '—';
    const formatted = formatUsd(totals?.cost ?? 0, lang);
    return state === 'partial' ? `≥ ${formatted}` : formatted;
}

export function formatPercent(fraction, lang) {
    if (fraction == null || !Number.isFinite(Number(fraction)))
        return '—';
    return new Intl.NumberFormat(locale(lang), {
        style: 'percent',
        maximumFractionDigits: 1,
    }).format(Number(fraction));
}
