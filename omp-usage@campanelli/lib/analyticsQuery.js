// Pure snapshot query and decoding for OMP usage analytics (no gi:// imports).

function unsupported(message) {
    const error = new Error(message);
    error.code = 'stats-unsupported';
    return error;
}

export function snapshotSql(nowMs) {
    const now = Math.trunc(nowMs);
    return `WITH t(now) AS (SELECT ${now}),
f AS (
 SELECT bucket ts, 1 hourly, provider, model, requests r, input_tokens i, output_tokens o, cache_read_tokens cr, cache_write_tokens cw, cost_total c, unpriced u, cached_prompt_cost pc, no_cache_input_cost nc, first_ts ft
 FROM message_rollup WHERE bucket NOT IN (SELECT bucket FROM rollup_dirty)
 UNION ALL
 SELECT m.timestamp, 0, m.provider, m.model, 1, m.input_tokens, m.output_tokens, m.cache_read_tokens, m.cache_write_tokens, m.cost_total,
  CASE WHEN m.total_tokens > 0 AND m.cost_total = 0 AND (m.provider = 'xai-oauth' OR m.cost_unpriced = 1) THEN 1 ELSE 0 END,
  CASE WHEN m.cost_no_cache_input > 0 THEN m.cost_input + m.cost_cache_read + m.cost_cache_write ELSE 0 END, COALESCE(m.cost_no_cache_input, 0), m.timestamp
 FROM rollup_dirty d JOIN messages m ON m.timestamp >= d.bucket AND m.timestamp < d.bucket + 3600000
),
p(k, cut) AS (SELECT '24h', now - 86400000 FROM t UNION ALL SELECT '7d', now - 604800000 FROM t UNION ALL SELECT '30d', now - 2592000000 FROM t UNION ALL SELECT 'all', 0 FROM t),
w AS (
 SELECT p.k, f.* FROM p JOIN f ON (f.hourly = 1 AND f.ts >= ((p.cut + 3599999) / 3600000) * 3600000) OR (f.hourly = 0 AND f.ts >= p.cut)
 UNION ALL
 SELECT p.k, m.timestamp, 0, m.provider, m.model, 1, m.input_tokens, m.output_tokens, m.cache_read_tokens, m.cache_write_tokens, m.cost_total,
  CASE WHEN m.total_tokens > 0 AND m.cost_total = 0 AND (m.provider = 'xai-oauth' OR m.cost_unpriced = 1) THEN 1 ELSE 0 END,
  CASE WHEN m.cost_no_cache_input > 0 THEN m.cost_input + m.cost_cache_read + m.cost_cache_write ELSE 0 END, COALESCE(m.cost_no_cache_input, 0), m.timestamp
 FROM p JOIN messages m ON p.cut > 0 AND m.timestamp >= p.cut AND m.timestamp < ((p.cut + 3599999) / 3600000) * 3600000
  AND (m.timestamp / 3600000) * 3600000 NOT IN (SELECT bucket FROM rollup_dirty)
),
top AS (SELECT provider, model FROM f GROUP BY 1, 2 ORDER BY SUM(i + o + cr + cw) DESC LIMIT 80),
g AS (SELECT k, provider, CASE WHEN (provider, model) IN (SELECT provider, model FROM top) THEN model ELSE '' END model, SUM(r) r, SUM(i) i, SUM(o) o, SUM(cr) cr, SUM(cw) cw, ROUND(TOTAL(c), 6) c, SUM(u) u, ROUND(TOTAL(pc), 6) pc, ROUND(TOTAL(nc), 6) nc FROM w GROUP BY 1, 2, 3),
s AS (SELECT ts, i + o + cr + cw n FROM f),
j(s) AS (SELECT hex(json_object(
 'v', 1,
 'now', (SELECT now FROM t),
 'first', (SELECT MIN(ft) FROM f),
 'rows', json((SELECT json_group_array(json_array(k, provider, model, r, i, o, cr, cw, c, u, pc, nc)) FROM g)),
 'hours', json((SELECT json_group_array(json_array(b, n)) FROM (SELECT (ts / 3600000) * 3600000 b, SUM(n) n FROM s, t WHERE ts >= (now / 3600000 - 23) * 3600000 GROUP BY 1))),
 'days', json((SELECT json_group_array(json_array(b, n)) FROM (SELECT date(ts / 1000, 'unixepoch', 'localtime') b, SUM(n) n FROM s, t WHERE date(ts / 1000, 'unixepoch', 'localtime') > date(now / 1000, 'unixepoch', 'localtime', '-30 days') GROUP BY 1))),
 'months', json((SELECT json_group_array(json_array(b, n)) FROM (SELECT strftime('%Y-%m', ts / 1000, 'unixepoch', 'localtime') b, SUM(n) n FROM s GROUP BY 1 ORDER BY 1 DESC LIMIT 12)))
))),
n(k) AS (SELECT 0 UNION ALL SELECT k + 1 FROM n, j WHERE (k + 1) * 108 < length(s))
SELECT substr(s, k * 108 + 1, 36) AS a, substr(s, k * 108 + 37, 36) AS b, substr(s, k * 108 + 73, 36) AS c FROM j, n ORDER BY k`;
}

export function decodeSnapshot(text) {
    const raw = String(text ?? '');
    if (raw.includes('[Output capped'))
        throw unsupported('statistics output was capped');

    let hex = '';
    let headerSkipped = false;
    for (const rawLine of raw.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line.startsWith('|'))
            continue;
        const inner = line.replace(/^\|/, '').replace(/\|$/, '');
        const cells = inner.split('|').map(cell => cell.trim());
        if (!headerSkipped) {
            headerSkipped = true;
            continue;
        }
        if (cells.every(cell => cell === '' || /^[-:]+$/.test(cell)))
            continue;
        for (const cell of cells) {
            if (cell === '')
                continue;
            if (!/^[0-9A-F]+$/.test(cell))
                throw unsupported('statistics output has an invalid cell');
            hex += cell;
        }
    }

    if (hex.length === 0 || hex.length % 2 !== 0)
        throw unsupported('statistics output is truncated');

    let parsed;
    try {
        const bytes = new Uint8Array(hex.length / 2);
        for (let i = 0; i < bytes.length; i++)
            bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
        const json = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
        parsed = JSON.parse(json);
    } catch {
        throw unsupported('statistics output is truncated or invalid');
    }

    if (!parsed || typeof parsed !== 'object' || parsed.v !== 1)
        throw unsupported('unsupported statistics snapshot version');
    for (const key of ['rows', 'hours', 'days', 'months']) {
        if (!Array.isArray(parsed[key]))
            throw unsupported(`statistics snapshot is missing ${key}`);
    }
    return parsed;
}
