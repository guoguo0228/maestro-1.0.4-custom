const scrollIntent = new WeakMap();
const rowHeights = new Map();
const widths = new Map();
const viewportRects = new Map();
const positions = new Map();
const following = new WeakMap();
const inputKeys = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

function remember(map, key, value, limit) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    if (map.size > limit) map.delete(map.keys().next().value);
}

export function noteTranscriptInput(element) {
    if (element) scrollIntent.set(element, performance.now());
}

export function transcriptInputIsActive(element) {
    const last = scrollIntent.get(element);
    return last !== undefined && performance.now() - last < 120;
}

export function pauseTranscriptTail(element) {
    following.get(element)?.pause();
}

export function followTranscriptTail(element, canFollow, startAtEnd = true) {
    let frame = 0;
    let paused = !startAtEnd;
    let resumeOnScroll = false;
    let initialFrames = startAtEnd ? 3 : 0;
    const atEnd = () => element.scrollHeight - element.clientHeight - element.scrollTop <= 2;
    const align = () => {
        if (!paused && (initialFrames > 0 || canFollow()) && !atEnd()) {
            element.scrollTop = element.scrollHeight;
        }
    };
    const queue = () => {
        if (!frame && !paused && (initialFrames > 0 || canFollow())) {
            frame = requestAnimationFrame(() => {
                frame = 0;
                align();
                if (initialFrames > 0 && --initialFrames > 0) queue();
            });
        }
    };
    const pause = () => {
        initialFrames = 0;
        paused = true;
        resumeOnScroll = false;
        cancelAnimationFrame(frame);
        frame = 0;
    };
    const input = event => {
        if (event.type === 'keydown' && !inputKeys.has(event.key)) return;
        if (event.type === 'pointerdown' && event.target !== element) return;
        noteTranscriptInput(element);
        pause();
        resumeOnScroll = event.type === 'wheel' ? event.deltaY > 0
            : event.type !== 'keydown' || ['ArrowDown', 'PageDown', 'End', ' '].includes(event.key);
    };
    const scroll = () => {
        if (resumeOnScroll && transcriptInputIsActive(element) && atEnd()) paused = false;
    };
    for (const type of ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown']) {
        element.addEventListener(type, input, { capture: true, passive: true });
    }
    element.addEventListener('scroll', scroll, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(queue) : null;
    observer?.observe(element);
    following.set(element, {
        pause, queue,
        pinned: () => !paused && (initialFrames > 0 || canFollow()),
        resume: () => { paused = false; resumeOnScroll = false; queue(); },
    });
    align();
    queue();
    return () => {
        pause();
        observer?.disconnect();
        for (const type of ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown']) {
            element.removeEventListener(type, input, true);
        }
        element.removeEventListener('scroll', scroll);
        following.delete(element);
    };
}

export function transcriptTailIsPinned(element) {
    return following.get(element)?.pinned() ?? false;
}

export function resumeTranscriptTail(element) {
    following.get(element)?.resume();
}

export function notifyTranscriptTail(element) {
    following.get(element)?.queue();
}

export function estimateTranscriptHeight(text, width, lineLimit, base, attachment = 0) {
    const charsPerLine = Math.max(24, Math.floor((width - 100) / 8));
    // Sample only the head for line density so estimates stay cheap during a cold switch.
    const sample = text.slice(0, 512);
    const sampleLines = (sample.match(/\n/g)?.length ?? 0) + 1;
    const cap = Number.isFinite(lineLimit) ? lineLimit : Infinity;
    const readLength = Math.min(text.length, Math.ceil(sample.length / sampleLines * cap) || text.length);
    const logicalLines = Math.min(cap, Math.ceil(sampleLines * readLength / Math.max(1, sample.length)));
    const wide = /[\u2e80-\uffef]/.test(sample) ? 1.35 : 1;
    const visualLines = Math.max(1, Math.ceil(readLength * wide / charsPerLine + logicalLines * .45));
    return base + Math.min(520, visualLines) * 20 + attachment;
}

export function useTranscriptViewport(React, useVirtualizer, options) {
    const { id, layout, rows, getKey, estimate, scrollRef, search, restore, initialTop, atBottom, paddingStart = 0 } = options;
    const [initial] = React.useState(() => restore ? positions.get(id) : undefined);
    const startsAtEnd = initial ? initial.atEnd : atBottom !== false;
    const getItemKey = React.useCallback(index => getKey(rows[index], index), [rows, getKey]);
    const [extent] = React.useState(() => ({
        width: widths.get(layout) ?? Math.max(320, window.innerWidth * 0.6),
        height: viewportRects.get(layout)?.height ?? Math.max(240, window.innerHeight - 150),
    }));
    const estimateWidth = extent.width;
    const cacheKey = (key, measuredWidth) => `${layout}|${Math.round(measuredWidth)}|${key}`;
    const viewport = useVirtualizer({
        count: rows.length,
        enabled: rows.length > 0,
        getScrollElement: () => scrollRef.current,
        getItemKey,
        paddingStart,
        estimateSize: index => rowHeights.get(cacheKey(getItemKey(index), estimateWidth)) ?? estimate(rows[index], estimateWidth),
        initialRect: extent,
        initialOffset: () => {
            const maximum = Math.max(0, viewport.getTotalSize() - viewport.getSize());
            if (initial?.key && !initial.atEnd) {
                const match = rows.findIndex((row, index) => getKey(row, index) === initial.key);
                if (match >= 0) return Math.min(maximum, viewport.getMeasurements()[match].start + initial.offset);
            }
            return startsAtEnd ? maximum : Math.min(maximum, Math.max(0, initialTop ?? 0));
        },
        overscan: search ? rows.length : 2,
        rangeExtractor: ({ startIndex, endIndex, overscan, count }) => {
            let first = Math.max(0, startIndex - overscan);
            let last = Math.min(count - 1, endIndex + overscan);
            const selection = window.getSelection?.();
            const root = scrollRef.current;
            if (root && selection && !selection.isCollapsed && root.contains(selection.anchorNode) && root.contains(selection.focusNode)) {
                for (const endpoint of [selection.anchorNode, selection.focusNode]) {
                    const element = endpoint.nodeType === 1 ? endpoint : endpoint.parentElement;
                    const index = Number(element?.closest('[data-index]')?.dataset.index);
                    if (Number.isInteger(index) && index >= 0 && index < count) {
                        first = Math.min(first, index);
                        last = Math.max(last, index);
                    }
                }
            }
            return Array.from({ length: last - first + 1 }, (_, index) => first + index);
        },
        useFlushSync: false,
        batchChatMeasurements: true,
        measureElement: (element, entry, instance) => {
            const box = entry?.borderBoxSize?.[0];
            const index = Number(element.dataset.index);
            if (!box && typeof ResizeObserver === 'function') return instance.getMeasurements()[index]?.size ?? instance.options.estimateSize(index);
            const measuredWidth = box?.inlineSize ?? element.offsetWidth;
            const height = Math.round(box?.blockSize ?? element.offsetHeight);
            if (height > 0 && measuredWidth > 0) {
                if (instance.scrollRect?.height > 0) remember(viewportRects, layout, instance.scrollRect, 64);
                remember(widths, layout, measuredWidth, 64);
                remember(rowHeights, cacheKey(getItemKey(index), measuredWidth), height, 4096);
            }
            return height;
        },
    });
    viewport.shouldAdjustScrollPositionOnItemSizeChange = (row, _delta, instance) =>
        row.end <= instance.getScrollOffset() + instance.scrollAdjustments + 1;

    function takeAnchor() {
        const element = scrollRef.current;
        if (!element) return null;
        const row = viewport.getVirtualItemForOffset(element.scrollTop);
        return row ? { key: row.key, offset: element.scrollTop - row.start, atEnd: element.scrollHeight - element.clientHeight - element.scrollTop <= 2 } : null;
    }

    function restoreAnchor(anchor) {
        const element = scrollRef.current;
        if (!element || !anchor) return;
        const match = rows.findIndex((row, index) => getKey(row, index) === anchor.key);
        if (match >= 0) element.scrollTop = viewport.getMeasurements()[match].start + anchor.offset;
    }

    function savePosition() {
        const anchor = takeAnchor();
        if (anchor) remember(positions, id, anchor, 64);
    }
    return { viewport, items: viewport.getVirtualItems(), takeAnchor, restoreAnchor, savePosition, startsAtEnd };
}

// ResizeObserver runs after layout. Apply measured geometry and its scroll
// correction together before paint, then reconcile content in React normally.
export function commitTranscriptGeometry(instance, target) {
    const measurements = instance.getMeasurements();
    let spacer;
    for (const element of instance.elementsCache.values()) {
        if (!element.isConnected) continue;
        const index = Number(element.dataset.index);
        const row = measurements[index];
        const frame = element.parentElement;
        if (!row || !frame?.hasAttribute('data-transcript-frame')) continue;
        spacer ??= frame.parentElement;
        const height = row.size + 'px';
        const transform = 'translateY(' + row.start + 'px)';
        if (frame.style.height !== height) frame.style.height = height;
        if (frame.style.transform !== transform) frame.style.transform = transform;
    }
    if (spacer?.hasAttribute('data-transcript-spacer')) {
        const height = instance.getTotalSize() + 'px';
        if (spacer.style.height !== height) spacer.style.height = height;
    }
    const element = instance.scrollElement;
    if (element && target !== null && Math.abs(element.scrollTop - target) > 0.5) {
        instance.scrollOffset = target;
        instance.scrollAdjustments = 0;
        element.scrollTop = target;
    }
}

export function hideOutgoingTranscript(sessionId) {
    for (const root of document.querySelectorAll('[data-primary-transcript]')) {
        if (root.dataset.transcriptSession !== sessionId) {
            root.setAttribute('data-transcript-outgoing', '');
        }
    }
}

export function bindTranscriptOwner(store, element, sessionId, tabId) {
    if (!element) return;
    const sync = state => {
        const selected = state.activeSessionId === sessionId;
        const active = selected && state.sessions.find(session => session.id === sessionId)?.activeTabId === tabId;
        element.toggleAttribute('data-transcript-outgoing', !active);
    };
    sync(store.getState());
    return store.subscribe(sync);
}

export async function waitForTranscriptIdle(element, cancelled) {
    const root = element?.closest('[data-transcript-viewport]');
    if (!root || root.dataset.transcriptSearch) return;
    while (!cancelled() && root.isConnected &&
           (transcriptInputIsActive(root) || navigator.scheduling?.isInputPending?.())) {
        await new Promise(resolve => setTimeout(resolve,32));
    }
}

export const DEFAULT_TRANSCRIPT_FILTER = Object.freeze({ mode: 'include', regex: false });

export const singleTranscriptKey = (row, index) => row?.id ?? index;
export const groupTranscriptKey = (row, index) => row?.key ?? `typing-${index}`;

export function groupTranscriptRows(messages, showMessage) {
    const occurrences = new Map();
    const rows = [];
    messages.forEach((msg, index) => {
        if (!showMessage(msg)) return;
        const key = msg.messageId || `${msg.timestamp}:${msg.from}`;
        const ordinal = occurrences.get(key) ?? 0;
        occurrences.set(key, ordinal + 1);
        rows.push({ msg, index, key: `${key}:${ordinal}` });
    });
    return rows;
}
