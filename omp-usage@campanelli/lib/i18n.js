// In-file translations (en, pt_BR). gettext/msgfmt is not available on the target
// machine and its session locale is en_US, so language is chosen in preferences.

const STRINGS = {
    en: {
        'title': 'OMP Usage',
        'loading': 'Loading…',
        'updatedAgo': 'updated {age} ago',
        'neverUpdated': 'not updated yet',
        'refresh': 'Refresh',
        'refreshing': 'Refreshing…',
        'preferences': 'Preferences',
        'accountN': 'Account {n}',
        'plan': 'plan: {plan}',
        'fetchedAgo': 'fetched {age} ago',
        'window5h': 'Current window (5h)',
        'window7d': 'Weekly',
        'windowMonthly': 'Monthly',
        'usedLeft': '{used}% used · {left}% left',
        'usedOnly': '{used}% used',
        'exhausted': 'exhausted',
        'noData': 'no data',
        'resetsIn': 'resets in {duration} · {date}',
        'resetting': 'resetting…',
        'resetLabel': 'reset: {label}',
        'savedResets': 'Saved resets: {count}',
        'savedReset': 'Saved reset',
        'expiresIn': 'expires in {duration} · {date}',
        'expired': 'expired',
        'clears': 'clears: {list}',
        'useReset': 'Use reset…',
        'policy': 'Policy: priority {priority} · reserve {reserve}% · {state}{remaining}',
        'policyRemaining': ' · {pct}% left',
        'capacity': 'Capacity',
        'capacityLine': '{window}: {used}/{accounts} {accountWord} used ({left}× left)',
        'accountSingular': 'account',
        'accountPlural': 'accounts',
        'withoutUsage': 'Accounts without usage data',
        'usageAuthRejected': 'usage auth rejected ({reason}); sign in again',
        'disabledCredentials': 'Disabled credentials',
        'orgPolicyRejected': 'Blocked by organization policy',
        'noAccounts': 'No accounts found. Run omp and use /login.',
        'errorFetch': 'Error: {message}',
        'errorNoOmp': 'omp not found. Set its path in Preferences.',
        'errorBadJson': 'Invalid usage output from omp.',
        'errorTimeout': 'omp usage timed out.',
        'errorGeneric': 'Could not read usage.',
        'polEligible': 'eligible',
        'polInsideReserve': 'inside reserve',
        'polExhausted': 'exhausted',
        'polUnknown': 'reserve unknown',
        'notifyUsageTitle': '{provider} — {window}: {used}% used',
        'notifyUsageExhaustedTitle': '{provider} — {window}: exhausted',
        'notifyUsageBodyReset': '{account}: {window} at {used}% used · resets in {duration} ({date})',
        'notifyUsageBodyExhaustedReset': '{account}: {window} exhausted · resets in {duration} ({date})',
        'notifyUsageBody': '{account}: {window} at {used}% used',
        'notifyExpiryTitle': '{provider}: saved reset expires in {duration}',
        'notifyExpiryBody': '{account} · {title} · expires {date}',
        'dialogTitle': 'Use saved reset?',
        'dialogAccount': 'Account: {account}',
        'dialogCredit': 'Reset: {title}',
        'dialogExpires': 'Expires: {date}',
        'dialogClears': 'Clears: {list}',
        'dialogUsage': 'Current usage: {list}',
        'dialogIrreversible': 'This consumes the saved reset and cannot be undone.',
        'dialogLowUsage': 'Usage is low ({pct}%): you would gain little by resetting now.',
        'dialogCancel': 'Cancel',
        'dialogConfirm': 'Use reset',
        'listResetsFailed': 'Could not check saved resets: {message}',
        'listResetsFailedShort': 'Could not check saved resets.',
        'resetUnavailable': 'Reset no longer available',
        'resetSpent': 'Reset applied',
        'resetNotConfirmed': 'Reset not confirmed',
        'resetNoMessage': 'omp did not confirm whether the reset was applied.',
        'resetNoOutput': 'omp reported success without a message.',
        'notifySource': 'OMP Usage',
        'prefsIntervalTitle': 'Update interval (seconds)',
        'prefsIntervalSubtitle': 'How often usage is fetched from omp (30–3600 seconds).',
        'prefsLanguageTitle': 'Language',
        'prefsLanguageSubtitle': 'Interface language.',
        'langSystem': 'System',
        'langEnglish': 'English',
        'langPortuguese': 'Português',
        'prefsPositionTitle': 'Top bar position',
        'prefsPositionSubtitle': 'Side of the top bar where the indicator is shown.',
        'positionLeft': 'Left',
        'positionCenter': 'Center',
        'positionRight': 'Right',
        'prefsPathTitle': 'omp executable',
        'prefsPathTooltip': 'Full path to omp. Leave empty to auto-detect.',
        'prefsNotifyUsageTitle': 'Usage alerts',
        'prefsNotifyUsageSubtitle': 'Notify when a limit reaches 80% and 95%.',
        'prefsNotifyExpiryTitle': 'Reset expiry alerts',
        'prefsNotifyExpirySubtitle': 'Notify when a saved reset has less than 24 hours left.',
    },
    pt_BR: {
        'title': 'OMP Usage',
        'loading': 'Carregando…',
        'updatedAgo': 'atualizado há {age}',
        'neverUpdated': 'ainda não atualizado',
        'refresh': 'Atualizar',
        'refreshing': 'Atualizando…',
        'preferences': 'Preferências',
        'accountN': 'Conta {n}',
        'plan': 'plano: {plan}',
        'fetchedAgo': 'obtido há {age}',
        'window5h': 'Janela atual (5h)',
        'window7d': 'Semanal',
        'windowMonthly': 'Mensal',
        'usedLeft': '{used}% usado · {left}% restante',
        'usedOnly': '{used}% usado',
        'exhausted': 'esgotado',
        'noData': 'sem dados',
        'resetsIn': 'reinicia em {duration} · {date}',
        'resetting': 'reiniciando…',
        'resetLabel': 'redefine: {label}',
        'savedResets': 'Resets salvos: {count}',
        'savedReset': 'Reset salvo',
        'expiresIn': 'expira em {duration} · {date}',
        'expired': 'expirado',
        'clears': 'zera: {list}',
        'useReset': 'Usar reset…',
        'policy': 'Política: prioridade {priority} · reserva {reserve}% · {state}{remaining}',
        'policyRemaining': ' · {pct}% restante',
        'capacity': 'Capacidade',
        'capacityLine': '{window}: {used}/{accounts} {accountWord} usado(s) ({left}× restante)',
        'accountSingular': 'conta',
        'accountPlural': 'contas',
        'withoutUsage': 'Contas sem dados de uso',
        'usageAuthRejected': 'autenticação de uso rejeitada ({reason}); entre de novo',
        'disabledCredentials': 'Credenciais desativadas',
        'orgPolicyRejected': 'Bloqueadas pela política da organização',
        'noAccounts': 'Nenhuma conta encontrada. Rode omp e use /login.',
        'errorFetch': 'Erro: {message}',
        'errorNoOmp': 'omp não encontrado. Defina o caminho nas Preferências.',
        'errorBadJson': 'Saída de uso inválida do omp.',
        'errorTimeout': 'omp usage demorou demais.',
        'errorGeneric': 'Não foi possível ler o uso.',
        'polEligible': 'elegível',
        'polInsideReserve': 'dentro da reserva',
        'polExhausted': 'esgotado',
        'polUnknown': 'reserva desconhecida',
        'notifyUsageTitle': '{provider} — {window}: {used}% usado',
        'notifyUsageExhaustedTitle': '{provider} — {window}: esgotado',
        'notifyUsageBodyReset': '{account}: {window} em {used}% usado · reinicia em {duration} ({date})',
        'notifyUsageBodyExhaustedReset': '{account}: {window} esgotado · reinicia em {duration} ({date})',
        'notifyUsageBody': '{account}: {window} em {used}% usado',
        'notifyExpiryTitle': '{provider}: reset salvo expira em {duration}',
        'notifyExpiryBody': '{account} · {title} · expira em {date}',
        'dialogTitle': 'Usar reset salvo?',
        'dialogAccount': 'Conta: {account}',
        'dialogCredit': 'Reset: {title}',
        'dialogExpires': 'Expira: {date}',
        'dialogClears': 'Zera: {list}',
        'dialogUsage': 'Uso atual: {list}',
        'dialogIrreversible': 'Isto consome o reset salvo e não pode ser desfeito.',
        'dialogLowUsage': 'O uso está baixo ({pct}%): você ganharia pouco resetando agora.',
        'dialogCancel': 'Cancelar',
        'dialogConfirm': 'Usar reset',
        'listResetsFailed': 'Não foi possível consultar os resets salvos: {message}',
        'listResetsFailedShort': 'Não foi possível consultar os resets salvos.',
        'resetUnavailable': 'Reset não está mais disponível',
        'resetSpent': 'Reset aplicado',
        'resetNotConfirmed': 'Reset não confirmado',
        'resetNoMessage': 'O omp não confirmou se o reset foi aplicado.',
        'resetNoOutput': 'O omp informou sucesso sem mensagem.',
        'notifySource': 'OMP Usage',
        'prefsIntervalTitle': 'Intervalo de atualização (segundos)',
        'prefsIntervalSubtitle': 'Com que frequência o uso é consultado no omp (30–3600 segundos).',
        'prefsLanguageTitle': 'Idioma',
        'prefsLanguageSubtitle': 'Idioma da interface.',
        'langSystem': 'Sistema',
        'langEnglish': 'English',
        'langPortuguese': 'Português',
        'prefsPositionTitle': 'Posição na barra superior',
        'prefsPositionSubtitle': 'Lado da barra superior onde o indicador aparece.',
        'positionLeft': 'Esquerda',
        'positionCenter': 'Centro',
        'positionRight': 'Direita',
        'prefsPathTitle': 'Executável do omp',
        'prefsPathTooltip': 'Caminho completo do omp. Deixe vazio para detectar automaticamente.',
        'prefsNotifyUsageTitle': 'Alertas de uso',
        'prefsNotifyUsageSubtitle': 'Notificar quando um limite atingir 80% e 95%.',
        'prefsNotifyExpiryTitle': 'Alertas de expiração de reset',
        'prefsNotifyExpirySubtitle': 'Notificar quando um reset salvo tiver menos de 24 horas restantes.',
    },
};

export function dicts() {
    return STRINGS;
}

export function createTranslator(language, systemLanguages = []) {
    let lang = language;
    if (lang !== 'en' && lang !== 'pt_BR') {
        const first = systemLanguages[0] ?? '';
        lang = /^pt/i.test(first) ? 'pt_BR' : 'en';
    }
    const table = STRINGS[lang] ?? STRINGS.en;
    return (key, vars) => {
        let text = table[key] ?? STRINGS.en[key] ?? key;
        if (vars) {
            text = text.replace(/\{(\w+)\}/g, (match, name) =>
                vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match);
        }
        return text;
    };
}

export function resolveLanguage(language, systemLanguages = []) {
    if (language === 'en' || language === 'pt_BR')
        return language;
    const first = systemLanguages[0] ?? '';
    return /^pt/i.test(first) ? 'pt_BR' : 'en';
}

// Window label for a limit: localized only for generic windows (not per-model).
export function windowLabel(t, limit) {
    const scope = limit?.scope ?? {};
    if (scope.modelId !== undefined || scope.sharedGroup !== undefined || scope.tier !== undefined)
        return limit?.label ?? limit?.window?.label ?? '';
    const id = limit?.window?.id ?? scope.windowId ?? null;
    if (id === '5h')
        return t('window5h');
    if (id === '7d')
        return t('window7d');
    if (id === 'monthly')
        return t('windowMonthly');
    return limit?.window?.label ?? limit?.label ?? id ?? '';
}
