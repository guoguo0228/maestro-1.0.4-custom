const providers = { codex: 'Codex', antigravity: 'Antigravity', 'deepseek-harness': 'DeepSeek Harness' };
const empty = [];

export function rosterChoices(sessions, members = empty, selected = empty) {
    const sources = sessions.filter(s => s.toolType !== 'terminal');
    const selectedIds = new Set(selected);
    const chosenNames = new Map(sources.filter(s => selectedIds.has(s.id)).map(s => [s.name, s.id]));
    return sources.map(session => {
        const member = members.find(m => m.sourceSessionId === session.id);
        const namesake = members.find(m => m.name === session.name);
        let reason = '';
        if (member) reason = '已入群';
        else if (namesake) reason = '群内已有同名成员';
        else if (chosenNames.has(session.name) && chosenNames.get(session.name) !== session.id) {
            reason = '已选同名智能体';
        }
        return { session, reason, checked: Boolean(member || (!reason && selectedIds.has(session.id))) };
    });
}

export function selectAll(choices) {
    const picked = new Map();
    for (const {session, reason} of choices) {
        if (!reason && !picked.has(session.name)) picked.set(session.name, session.id);
    }
    return [...picked.values()];
}

export function failureMessage(report, sessions) {
    const issues = report?.results.filter(row => row.status === 'failed' || row.warning) || [];
    const details = issues.map(row => (row.name || sessions.find(s => s.id === row.id)?.name || row.id) + '：' + (row.warning || row.error));
    if (report?.refreshError) details.push('成员名单刷新失败：' + report.refreshError);
    return details.join('；');
}

export function MemberList({ React, theme, sessions, members, selected, onChange, disabled = false, title }) {
    const h = React.createElement;
    const choices = rosterChoices(sessions, members, selected);
    const controls = { type: 'button', className: 'text-xs px-2 py-1 rounded hover:bg-white/5', style: {color: theme.colors.accent} };
    return h('fieldset', {disabled, className: 'mb-4 min-w-0'},
        h('legend', {className: 'text-sm font-medium mb-2'}, title),
        h('div', {className: 'flex items-center gap-2 mb-2'},
            h('button', {...controls, onClick: () => onChange(selectAll(choices))}, '全选'),
            h('button', {...controls, onClick: () => onChange([])}, '清空')),
        h('div', {className: 'overflow-y-auto rounded border', style: {maxHeight: '15rem', borderColor: theme.colors.border}},
            choices.length === 0 && h('p', {className: 'text-sm p-3'}, '没有可加入的智能体。'),
            choices.map(({session, reason, checked}) => {
                const provider = providers[session.toolType] || session.toolType;
                const path = session.sessionSshRemoteConfig?.workingDirOverride || session.cwd;
                return h('label', {key: session.id, className: 'flex items-start gap-2 px-3 py-2 text-sm',
                    style: {color: reason ? theme.colors.textDim : theme.colors.textMain}},
                    h('input', {type: 'checkbox', checked, disabled: Boolean(reason),
                        onChange: event => onChange(event.target.checked ? [...selected, session.id] : selected.filter(id => id !== session.id))}),
                    h('span', {className: 'min-w-0'},
                        h('span', {className: 'block break-words'}, session.name, reason && ' · ' + reason),
                        h('span', {className: 'block text-xs break-all', style: {color: theme.colors.textDim}},
                            provider, path && ' · ' + path)));
            })));
}

export function AddMembersDialog({ React, Modal, Footer, priority, theme, groupChatId, sessions, members, onClose, add }) {
    const h = React.createElement;
    const [selected, setSelected] = React.useState([]);
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState('');
    const inFlight = React.useRef(false);
    const choices = rosterChoices(sessions, members, selected);
    const eligible = choices.filter(row => row.checked && !row.reason).map(row => row.session.id);
    async function confirm() {
        if (inFlight.current || !eligible.length) return;
        inFlight.current = true;
        setBusy(true);
        setError('');
        try {
            const report = await add(groupChatId, eligible);
            const message = failureMessage(report, sessions);
            if (!message) { onClose(); return; }
            setError(message);
            setSelected(report.results.filter(row => row.status === 'failed').map(row => row.id));
        } catch (error) {
            setError(String(error?.message || error));
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    }
    const cancel = () => { if (!inFlight.current) onClose(); };
    return h(Modal, {theme, title: '添加智能体', priority, onClose: cancel, width: 560,
        footer: h(Footer, {theme, onCancel: cancel, onConfirm: confirm, confirmLabel: busy ? '正在添加…' : '确认添加',
            confirmDisabled: busy || !eligible.length})},
        h(MemberList, {React, theme, sessions, members, selected, onChange: setSelected, disabled: busy, title: '可选智能体'}),
        error && h('p', {role: 'alert', className: 'text-sm break-words', style: {color: theme.colors.error}}, error));
}

