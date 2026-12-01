import React, { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { DefaultSettings } from "../../utils/constants";
import HartrenMark from './HartrenMark';
import AssistantMicCluster, { readMicState, AssistantMicState } from '../AssistantMic/AssistantMicCluster';
import {
    ASSISTANT_HIDE_LABEL,
    ASSISTANT_MOVE_TITLE,
    ASSISTANT_OPEN_LABEL,
    MIC_TOOLTIP,
    isFirstVisit,
    readStoredFlag,
    useAssistantNudge,
    useEscapeToClose,
    useWidgetDrag,
    writeStoredFlag,
} from '../AssistantWidget/assistantWidget';
import { AssistantMoveHandle, AssistantNudge, AssistantWaitingDot } from '../AssistantWidget/AssistantWidgetParts';
import { syncAssistantToolbarButton } from '../../utils/syncAssistantToolbarButton';
import '../AssistantWidget/assistantWidget.css';
import './Assistant.css';
import { isTrustedHostMessage } from '../../utils/hostOrigins';

function readSpeakerOn(service) {
    const state = service.getExistingAgent?.()?.getState?.();
    if (state && typeof state.isMuted === 'boolean') {
        return !state.isMuted;
    }
    // Speaker is off by default.
    return false;
}

function readIsListening(state) {
    if (state && typeof state.isListening === 'boolean') return state.isListening;
    return state?.micState === 'listening';
}

const WIDGET_POSITION_KEY = 'hartren.assistant.widgetPosition';

function readWidgetPosition() {
    try {
        const raw = localStorage.getItem(WIDGET_POSITION_KEY);
        if (!raw) return null;
        const pos = JSON.parse(raw);
        if (typeof pos?.left === 'number' && typeof pos?.top === 'number') return pos;
    } catch {
        // private mode / blocked storage
    }
    return null;
}

function writeWidgetPosition(pos) {
    try {
        localStorage.setItem(WIDGET_POSITION_KEY, JSON.stringify(pos));
    } catch {
        // private mode / blocked storage
    }
}

function clampWidgetPosition(left, top, width, height) {
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const maxTop = Math.max(8, window.innerHeight - height - 8);
    return {
        left: Math.min(Math.max(8, left), maxLeft),
        top: Math.min(Math.max(8, top), maxTop),
    };
}

/** Open or closed chat, remembered per browser. Written only when the user opens or closes it. */
export const CHAT_OPEN_KEY = 'hartren.assistant.chatOpen';
/** The viewer's Report data (Reporting column). Typing here by hand can bring up the nudge. */
export const REPORT_DATA_SELECTOR = '.rr-data';
/** Same phone query as the reporting mode's panel layout (COMPACT_QUERY). */
const COMPACT_QUERY =
    '(max-width: 767px), (max-width: 991px) and (orientation: landscape), (max-height: 520px) and (orientation: landscape)';

function isCompactScreen() {
    return typeof window !== 'undefined' && !!window.matchMedia?.(COMPACT_QUERY)?.matches;
}

const VIEWER_HIDDEN_MESSAGE = 'hartren:viewer-hidden';


/**
 * sessionId|reportId of the report open in Reporting; `sessionId|` for a brand-new report whose id
 * the server has not given yet (it is created on the first write); null when no session is open.
 */
function readReportKey(reportingDataService) {
    const sessionId = reportingDataService?.getSession?.()?.sessionId;
    const reportId = reportingDataService?.getReportId?.();
    if (!sessionId && !reportId) return null;
    return `${sessionId ?? ''}|${reportId ?? ''}`;
}

/** The report cannot change any more: it is signed. */
function readReportLocked(reportingStateService) {
    const state = reportingStateService?.getState?.();
    return state?.status === 'signed';
}

function Assistant({ servicesManager, commandsManager, srReport = false, nudgeIdleMs = undefined, nudgeTimeoutMs = undefined, recordingDisabled = false }) {
    const { assistantStateService, ohifAssistantService } = servicesManager.services;
    const widgetRef = useRef<HTMLDivElement | null>(null);
    const headRef = useRef<HTMLButtonElement | null>(null);
    const [chatOpen, setChatOpen] = useState(() => !!assistantStateService?.isChatPanelVisible?.());
    const chatOpenRef = useRef(chatOpen);
    chatOpenRef.current = chatOpen;
    // The toolbar Assistant button shows or hides this widget. Missing the flag means shown.
    const [widgetVisible, setWidgetVisible] = useState(
        () => assistantStateService?.isAssistantWidgetVisible?.() !== false
    );
    // A reply came in while the chat was hidden: the logo shows a dot until it opens.
    const [waiting, setWaiting] = useState(false);

    const [assistantState, setAssistantState] = useState(() => {
        const saved = readWidgetPosition();
        const clamped = saved
            ? clampWidgetPosition(saved.left, saved.top, 0, 0)
            : null;
        return {
        isDragging: false,
        style: clamped
            ? { position: 'fixed', left: clamped.left, top: clamped.top, right: 'auto', bottom: 'auto' }
            : {},
        position: clamped ? { x: clamped.left, y: clamped.top } : { x: 0, y: 0 },
        messageVisible: false,
        message: '',
        isEnabled: ohifAssistantService.isAssistantEnabled(),
        speakerOn: readSpeakerOn(ohifAssistantService),
        micState: readMicState(ohifAssistantService.getExistingAgent?.()?.getState?.()) as AssistantMicState,
        isListening: readIsListening(ohifAssistantService.getExistingAgent?.()?.getState?.()),
        micLevel: 0,
        };
    });

    // Re-clamp after mount (and on resize) with the measured widget size.
    // The initializer uses width=height=0, which can leave only an 8px sliver on screen.
    useLayoutEffect(() => {
        const widget = document.getElementById('floating-assistant');
        if (!widget) return undefined;

        const apply = () => {
            const rect = widget.getBoundingClientRect();
            setAssistantState((prev) => {
                if (prev.style?.position !== 'fixed' || typeof prev.style.left !== 'number') {
                    return prev;
                }
                const next = clampWidgetPosition(
                    prev.style.left,
                    typeof prev.style.top === 'number' ? prev.style.top : prev.position.y,
                    rect.width || 0,
                    rect.height || 0,
                );
                if (next.left === prev.style.left && next.top === prev.style.top) return prev;
                return {
                    ...prev,
                    position: { x: next.left, y: next.top },
                    style: {
                        ...prev.style,
                        left: next.left,
                        top: next.top,
                        right: 'auto',
                        bottom: 'auto',
                    },
                };
            });
        };

        apply();
        window.addEventListener('resize', apply);
        return () => window.removeEventListener('resize', apply);
    }, []);

    useEffect(() => {
        if (srReport) return;

        const handleAIResponse = (message) => {
            if (!message || message === "''") {
                setAssistantState(prev => ({ ...prev, messageVisible: false }));
                return;
            };
            setAssistantState(prev => ({ ...prev, message, messageVisible: true }));
            if (!chatOpenRef.current) setWaiting(true);
            showTooltipMessage(message);
        };

        const { unsubscribe } = assistantStateService.subscribe(
            assistantStateService.EVENTS.AI_RESPONDED,
            handleAIResponse
        );

        return () => unsubscribe();
    }, [srReport]);

    useEffect(() => {
        const syncFromService = () => {
            setAssistantState(prev => ({
                ...prev,
                isEnabled: ohifAssistantService.isAssistantEnabled(),
                speakerOn: readSpeakerOn(ohifAssistantService),
                micState: readMicState(ohifAssistantService.getExistingAgent?.()?.getState?.()),
                isListening: readIsListening(ohifAssistantService.getExistingAgent?.()?.getState?.()),
            }));
        };

        const unsubs = [
            assistantStateService.subscribe(assistantStateService.EVENTS.ASSISTANT_STATE_CHANGED, syncFromService),
            assistantStateService.subscribe(assistantStateService.EVENTS.ASSISTANT_VOICE_STATE_CHANGED, (result) => {
                const state = result?.state ?? ohifAssistantService.getExistingAgent?.()?.getState?.();
                const speakerOn = readSpeakerOn(ohifAssistantService);
                const micState = readMicState(state);
                const isListening = readIsListening(state);
                // The same state again (assistant-js 2.5.0 fires RECORDING again when it re-acquires the mic
                // mid-session) changes nothing.
                setAssistantState(prev =>
                    prev.speakerOn === speakerOn && prev.micState === micState && prev.isListening === isListening
                        ? prev
                        : { ...prev, speakerOn, micState, isListening }
                );
            }),
        ];

        return () => unsubs.forEach(({ unsubscribe }) => unsubscribe());
    }, [assistantStateService, ohifAssistantService]);

    useEffect(() => {
        const destroy = () => ohifAssistantService.destroy?.();
        window.addEventListener('pagehide', destroy);
        return () => {
            window.removeEventListener('pagehide', destroy);
            destroy();
        };
    }, [ohifAssistantService]);

    // A page that frames the viewer may hide it with CSS instead of unloading it, so
    // unmount/pagehide/onModeExit never run. That page posts this message instead.
    useEffect(() => {
        const onMessage = (event) => {
            if (!isTrustedHostMessage(event)) return;
            if (event.data?.type !== VIEWER_HIDDEN_MESSAGE) return;
            // destroy() already stops recognition and broadcasts OFF. Do not call
            // stopListening afterwards: it goes through _ensureAgent and would
            // create a new agent in the hidden iframe.
            ohifAssistantService.destroy?.();
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [ohifAssistantService]);

    useEffect(() => {
        let current = null;
        let off = null;
        const onLevel = ({ level } = { level: 0 }) => {
            const next = typeof level === 'number' && Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
            setAssistantState(prev => (prev.micLevel === next ? prev : { ...prev, micLevel: next }));
        };
        const attach = () => {
            // Read-only: do not create an agent just to subscribe, including after pagehide destroy.
            const agent = ohifAssistantService.getExistingAgent?.();
            if (agent === current) return;
            off?.();
            off = null;
            current = agent;
            if (agent?.onMicLevel) {
                const unsub = agent.onMicLevel(onLevel);
                off = typeof unsub === 'function' ? unsub : null;
            }
        };
        attach();
        const unsubs = [
            assistantStateService.subscribe(assistantStateService.EVENTS.ASSISTANT_STATE_CHANGED, attach),
            assistantStateService.subscribe(assistantStateService.EVENTS.ASSISTANT_VOICE_STATE_CHANGED, attach),
        ];
        return () => {
            off?.();
            unsubs.forEach(({ unsubscribe }) => unsubscribe());
        };
    }, [assistantStateService, ohifAssistantService]);

    const toggleSpeaker = useCallback(() => {
        if (assistantState.speakerOn) {
            ohifAssistantService.mute();
        } else {
            ohifAssistantService.unMute();
        }
        // Read back: do not flip local state before an agent exists (unMute is then a no-op).
        setAssistantState(prev => ({ ...prev, speakerOn: readSpeakerOn(ohifAssistantService) }));
    }, [assistantState.speakerOn, ohifAssistantService]);

    const openChat = useCallback(() => {
        commandsManager?.runCommand?.('activateAssistant');
    }, [commandsManager]);

    const handleHeadKeyDown = (e) => {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) toggleChat();
        }
    };

    const stopMicIfListening = useCallback(() => {
        const state = ohifAssistantService.getExistingAgent?.()?.getState?.();
        const active = typeof state?.isListening === 'boolean'
            ? state.isListening
            : assistantState.micState === 'listening';
        if (!active) return;
        setAssistantState(prev => ({ ...prev, isListening: false, micState: 'paused' }));
        ohifAssistantService.stopListening(true);
    }, [assistantState.micState, ohifAssistantService]);

    const toggleMic = useCallback(() => {
        // speaking is not mic-on: a click during a reply with the mic off must start listening.
        const state = ohifAssistantService.getExistingAgent?.()?.getState?.();
        const active = typeof state?.isListening === 'boolean'
            ? state.isListening
            : assistantState.micState === 'listening';
        if (active) {
            stopMicIfListening();
            return;
        }
        if (!ohifAssistantService.isAssistantEnabled()) {
            ohifAssistantService.setAssistantEnabled(true);
        }
        if (ohifAssistantService.speakGreeting() && readSpeakerOn(ohifAssistantService)) {
            ohifAssistantService.speak(DefaultSettings.general?.greetingMessage, () => {
                if (ohifAssistantService.isAssistantEnabled()) {
                    ohifAssistantService.startListening();
                }
                ohifAssistantService.turnOffGreeting();
            });
        } else {
            setAssistantState(prev => ({ ...prev, isListening: true, micState: 'listening' }));
            ohifAssistantService.startListening();
        }
    }, [assistantState.micState, ohifAssistantService, stopMicIfListening]);

    const showTooltipMessage = (message) => {
        setTimeout(() => {
            setAssistantState(prev => ({ ...prev, messageVisible: false }));
        }, 4000);
    };

    // The chat panel mounts and unmounts as its tab shows or hides: follow it.
    useEffect(() => {
        const event = assistantStateService?.EVENTS?.CHAT_PANEL_VISIBILITY_CHANGED;
        if (!event) return undefined;
        const { unsubscribe } = assistantStateService.subscribe(event, ({ visible }) => {
            setChatOpen(!!visible);
            if (visible) setWaiting(false);
        });
        setChatOpen(!!assistantStateService.isChatPanelVisible?.());
        return unsubscribe;
    }, [assistantStateService]);

    useEffect(() => {
        const event = assistantStateService?.EVENTS?.ASSISTANT_WIDGET_VISIBILITY_CHANGED;
        if (!event || typeof assistantStateService?.subscribe !== 'function') return undefined;
        const { unsubscribe } = assistantStateService.subscribe(event, ({ visible }) => {
            setWidgetVisible(visible !== false);
        });
        setWidgetVisible(assistantStateService.isAssistantWidgetVisible?.() !== false);
        return unsubscribe;
    }, [assistantStateService]);

    // Hiding the widget must stop dictation: the component stays mounted (return null)
    // but the agent would otherwise keep listening with nothing on screen.
    useEffect(() => {
        if (widgetVisible) return undefined;
        stopMicIfListening();
        return undefined;
    }, [widgetVisible, stopMicIfListening]);

    // Keep the toolbar button's pressed / aria-pressed state in step after OHIF re-renders it.
    const { toolbarService } = servicesManager.services;
    useEffect(() => {
        const sync = () => syncAssistantToolbarButton(widgetVisible);
        sync();
        const raf = requestAnimationFrame(sync);
        const subs = [];
        for (const name of ['TOOL_BAR_MODIFIED', 'TOOL_BAR_STATE_MODIFIED']) {
            const event = toolbarService?.EVENTS?.[name];
            if (event && typeof toolbarService?.subscribe === 'function') {
                subs.push(toolbarService.subscribe(event, sync));
            }
        }
        return () => {
            cancelAnimationFrame(raf);
            subs.forEach((sub) => (typeof sub === 'function' ? sub() : sub?.unsubscribe?.()));
        };
    }, [widgetVisible, toolbarService]);

    // Put the chat back the way the user left it on this browser. A new user on a desktop gets it
    // open (the layout already opens it there); a phone keeps its closed drawer. Runs after the
    // layout has subscribed to chat panel requests (a child's effects run before its parent's).
    useEffect(() => {
        if (srReport) return undefined;
        const first = isFirstVisit();
        const stored = readStoredFlag(CHAT_OPEN_KEY);
        const want = stored !== null ? stored : first && !isCompactScreen() ? true : null;
        if (want === null) return undefined;
        const timer = setTimeout(() => {
            const visible = !!assistantStateService?.isChatPanelVisible?.();
            if (want === visible) return;
            if (want) openChat();
            else assistantStateService?.requestChatPanel?.(false);
        }, 0);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const toggleChat = () => {
        writeStoredFlag(CHAT_OPEN_KEY, !chatOpenRef.current);
        openChat();
    };

    useEscapeToClose(
        chatOpen,
        () => [widgetRef.current, document.querySelector('.assistant-chatbot')],
        () => {
            writeStoredFlag(CHAT_OPEN_KEY, false);
            assistantStateService?.requestChatPanel?.(false);
            headRef.current?.focus?.();
        },
    );

    // The logo, mic and speaker move as one, from any of them.
    const { dragging, handleProps, keyProps, announcement } = useWidgetDrag({
        getStart: () => {
            const widget = widgetRef.current;
            if (!widget) return null;
            const rect = widget.getBoundingClientRect();
            return {
                left: rect.left,
                top: rect.top,
                size: { width: rect.width, height: rect.height },
                bounds: { width: window.innerWidth, height: window.innerHeight },
            };
        },
        onMove: (next) => {
            setAssistantState(prev => ({
                ...prev,
                isDragging: true,
                position: { x: next.left, y: next.top },
                style: { position: 'fixed', left: next.left, top: next.top, right: 'auto', bottom: 'auto' },
            }));
        },
        onEnd: (next) => {
            writeWidgetPosition({ left: next.left, top: next.top });
            setAssistantState(prev => ({ ...prev, isDragging: false }));
        },
    });

    // The open report and whether it can still change, kept current so a switch, a sign or a lock
    // drops the nudge at once.
    const { reportingDataService, reportingStateService } = servicesManager.services;
    const [reportKey, setReportKey] = useState(() => readReportKey(reportingDataService));
    const [reportLocked, setReportLocked] = useState(() => readReportLocked(reportingStateService));
    const nudgeRef = useRef<{ dismiss: () => void } | null>(null);
    useEffect(() => {
        const sync = () => {
            setReportKey(readReportKey(reportingDataService));
            setReportLocked(readReportLocked(reportingStateService));
        };
        // Opening a session is always another report, even from a new one that had no id yet.
        const opened = () => {
            nudgeRef.current?.dismiss();
            sync();
        };
        const subs = [];
        const dataEvents = reportingDataService?.constructor?.EVENTS ?? reportingDataService?.EVENTS;
        for (const name of ['SESSION_CHANGED', 'LETTER_CHANGED', 'ITEMS_CHANGED']) {
            if (dataEvents?.[name] && typeof reportingDataService?.subscribe === 'function') {
                subs.push(reportingDataService.subscribe(dataEvents[name], name === 'SESSION_CHANGED' ? opened : sync));
            }
        }
        const stateEvent = reportingStateService?.EVENTS?.STATE_CHANGED ?? reportingStateService?.constructor?.EVENTS?.STATE_CHANGED;
        if (stateEvent && typeof reportingStateService?.subscribe === 'function') {
            subs.push(reportingStateService.subscribe(stateEvent, sync));
        }
        sync();
        return () => subs.forEach((sub) => (typeof sub === 'function' ? sub() : sub?.unsubscribe?.()));
    }, [reportingDataService, reportingStateService]);
    const recordBlocked = reportLocked || recordingDisabled;

    // Typed into Report data by hand: offer to generate or to record a finding (once per report).
    // Never on a signed or locked report.
    const nudge = useAssistantNudge({
        container: REPORT_DATA_SELECTOR,
        reportKey,
        // A new report gets its id on its first write, with no event: read it again when typing
        // and when the pause ends, so the first typing in a new report still nudges.
        readReportKey: () => readReportKey(reportingDataService),
        enabled: widgetVisible && !srReport && !reportLocked,
        idleMs: nudgeIdleMs,
        timeoutMs: nudgeTimeoutMs,
    });
    nudgeRef.current = nudge;
    const onNudgeGenerate = () => {
        nudge.dismiss();
        commandsManager?.runCommand?.('updateReport');
    };
    const onNudgeRecord = () => {
        nudge.dismiss();
        if (recordBlocked) return;
        const state = ohifAssistantService.getExistingAgent?.()?.getState?.();
        const active = typeof state?.isListening === 'boolean' ? state.isListening : assistantState.micState === 'listening';
        if (!active) toggleMic();
    };

    if (!widgetVisible) {
        return null;
    }

    return (
        <div
            id="floating-assistant"
            ref={widgetRef}
            className={`flex htrn-aw${srReport ? ' sr-report-assistant' : ''}`}
            data-open={chatOpen ? 'true' : 'false'}
            style={assistantState.style}
        >
            {nudge.visible ? (
                <AssistantNudge onGenerate={onNudgeGenerate} onRecord={onNudgeRecord} onDismiss={nudge.dismiss} recordDisabled={recordBlocked} />
            ) : assistantState.messageVisible &&
                assistantState.micState !== 'off' &&
                assistantState.micState !== 'paused' &&
                !srReport &&
                <div className="assistant-overlay-tooltip">
                    <span>{assistantState.message}</span>
                </div>
            }

            <div
                className="htrn-assistant-cluster htrn-aw-dock"
                data-open={chatOpen ? 'true' : 'false'}
                data-dragging={dragging ? 'true' : undefined}
                title={ASSISTANT_MOVE_TITLE}
                {...handleProps}
            >
                <button
                    ref={headRef}
                    type="button"
                    aria-label="Assistant"
                    aria-expanded={chatOpen}
                    className="assistant-toggle-button rpt-head htrn-aw-logo"
                    onClick={toggleChat}
                    onKeyDown={handleHeadKeyDown}
                    title={chatOpen ? ASSISTANT_HIDE_LABEL : ASSISTANT_OPEN_LABEL}
                >
                    <HartrenMark />
                    <AssistantWaitingDot show={!chatOpen && (waiting || nudge.visible)} />
                </button>
                <AssistantMoveHandle onKeyDown={keyProps.onKeyDown} onClick={keyProps.onClick} announcement={announcement} />
                <AssistantMicCluster
                    micState={assistantState.micState}
                    speakerOn={assistantState.speakerOn}
                    micLevel={assistantState.micState === 'listening' ? assistantState.micLevel : 0}
                    isListening={assistantState.isListening}
                    micDisabled={reportLocked && !assistantState.isListening}
                    micTitle={MIC_TOOLTIP}
                    onToggleMic={toggleMic}
                    onToggleSpeaker={toggleSpeaker}
                />
            </div>
        </div>
    );
}

export default Assistant;
