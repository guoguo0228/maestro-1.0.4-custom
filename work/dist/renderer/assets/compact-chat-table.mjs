
const MIN_CELLS = 384;
const escaped = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
const escapeHTML = text => text.replace(/[&<>"']/g, char => escaped[char]);
const cellStyle = 'padding:8px 12px;border-bottom:1px solid var(--maestro-table-border);';
const textCell = /^[\p{L}\p{N}\p{M} \t_,，。；（）、%+−–—-]*$/u;
const inlineMarkup = /(^|[^\p{L}\p{N}])_|_($|[^\p{L}\p{N}])/u;
function cells(line) {
    return /^\|.*\|$/.test(line) ? line.slice(1, -1).split('|').map(cell => cell.replace(/^[ \t]+|[ \t]+$/g, '')) : null;
}

function cellHTML(tag, value, align) {
    const style = tag === 'th' ? 'white-space:nowrap;' :
        'overflow-wrap:break-word;white-space:normal;vertical-align:top;';
    const alignment = align || (tag === 'th' ? 'left' : '');
    return '<' + tag + ' style="' + cellStyle + style +
        (alignment ? 'text-align:' + alignment + ';' : '') + '">' + value + '</' + tag + '>';
}

function makePlainHTML(rows, alignment) {
    return rows.map((row, i) => {
        const tag = i === 0 ? 'th' : 'td';
        return (i === 0 ? '<thead>' : i === 1 ? '<tbody>' : '') + '<tr>' +
            row.map((value, col) => cellHTML(tag, escapeHTML(value), alignment[col])).join('') +
            '</tr>' + (i === 0 ? '</thead>' : i === rows.length - 1 ? '</tbody>' : '');
    }).join('');
}

// Fast path for large top-level rectangular GFM tables whose cells have no
// inline Markdown or application directives. The regular compiler owns the
// document around them, and any ambiguous syntax takes the ordinary path.
export function extractPlainChatTables(source) {
    if (source.length < 1536 || !source.includes('\n|') ||
        /^\uFEFF?(?:---|\+\+\+)[ \t]*(?:\r?\n|$)/.test(source)) return null;
    const lines = source.split(/\r?\n/);
    const tables = new Map();
    let markerId = 0;
    let fence = null;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (fence) {
            const close = /^ {0,3}([\x60]+|~+)[ \t]*$/.exec(line);
            if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
            continue;
        }
        const open = /^ {0,3}([\x60]{3,}|~{3,})(.*)$/.exec(line);
        if (open) {
            if (open[1][0] === '\x60' && open[2].includes('\x60')) return null;
            fence = open[1];
            continue;
        }
        // Nested or ambiguous fences and document extensions are owned by the
        // full parser. Text inside a recognized fenced block is always opaque.
        if (/[\x60~]{3}|[<$]|::|\[\^/.test(line)) return null;
        if (i + 2 >= lines.length) continue;
        if ((i > 0 && !/^[ \t]*$/.test(lines[i-1])) || !lines[i].startsWith('|')) continue;
        const header = cells(lines[i]);
        const separator = cells(lines[i+1]);
        if (!header || !separator || header.length !== separator.length ||
            !separator.every(cell => /^:?-+:?$/.test(cell))) continue;
        const rows = [header];
        let next = i+2;
        while (next < lines.length && !/^[ \t]*$/.test(lines[next])) {
            const row = cells(lines[next]);
            if (!row || row.length !== header.length) break;
            rows.push(row);
            next++;
        }
        if ((next < lines.length && !/^[ \t]*$/.test(lines[next])) || rows.length*header.length < MIN_CELLS ||
            rows.some(row => row.some(cell => !textCell.test(cell) || inlineMarkup.test(cell)))) continue;
        const alignment = separator.map(cell =>
            cell.endsWith(':') ? (cell.startsWith(':') ? 'center' : 'right') : cell.startsWith(':') ? 'left' : '');
        let marker;
        do { marker = 'MaestroStaticTableBlock' + ++markerId + 'End'; } while (source.includes(marker));
        tables.set(marker, makePlainHTML(rows, alignment));
        lines.splice(i, next-i, marker);
    }
    return tables.size && !fence ? {text:lines.join('\n'), tables} : null;
}

// Already parsed text-only tables can use the same compact HTML path even
// when a document requires the full compiler (for example fenced snippets).
// Leave all custom attributes, links and interactive cells to React.
export function packParsedChatTable(node) {
    const groups = node.children.filter(child => child.type !== 'text' || child.value.trim());
    if (Object.keys(node.properties ?? {}).length || groups.some(group =>
        !['thead','tbody','tfoot'].includes(group.tagName) || Object.keys(group.properties ?? {}).length)) return null;
    // Formatted HAST includes whitespace nodes. Even counting those, a small
    // table cannot qualify. Avoid allocating cell HTML on its ordinary path.
    let upperBound = 0;
    for (const group of groups) {
        for (const row of group.children) upperBound += row.children?.length ?? 0;
    }
    if (upperBound < MIN_CELLS) return null;
    let count = 0;
    const result = [];
    for (const group of groups) {
        result.push('<' + group.tagName + '>');
        for (const row of group.children) {
            if (row.type === 'text' && !row.value.trim()) continue;
            if (row.tagName !== 'tr' || Object.keys(row.properties ?? {}).length) return null;
            result.push('<tr>');
            for (const cell of row.children) {
                if (cell.type === 'text' && !cell.value.trim()) continue;
                const {align = '', ...properties} = cell.properties ?? {};
                if (!['td','th'].includes(cell.tagName) || Object.keys(properties).length ||
                    !['','left','right','center'].includes(align) ||
                    cell.children.some(child => child.type !== 'text')) return null;
                result.push(cellHTML(cell.tagName, cell.children.map(child => escapeHTML(child.value)).join(''), align));
                count++;
            }
            result.push('</tr>');
        }
        result.push('</' + group.tagName + '>');
    }
    return count >= MIN_CELLS ? result.join('') : null;
}

