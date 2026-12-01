import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SessionEntry } from '../../services/OHIFAssistantService/OHIFAssistantService';
import './SessionSwitcher.css';

interface Props {
    sessions: SessionEntry[];
    activeSessionId: string | null;
    onSessionSelect: (entry: SessionEntry) => void;
    onNewSession: () => void;
    disabled?: boolean;
}

function formatSessionLabel(entry: SessionEntry, index: number, total: number): string {
    try {
        const date = new Date(entry.createdAt);
        const month = date.toLocaleString('en-US', { month: 'short' });
        const day = date.getDate();
        const time = date.toLocaleString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
        return `${month} ${day}, ${time}`;
    } catch {
        return `Session ${total - index}`;
    }
}

const SessionSwitcher: React.FC<Props> = ({ sessions, activeSessionId, onSessionSelect, onNewSession, disabled = false }) => {
    const [isOpen, setIsOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);

    const activeSession = useMemo(
        () => sessions.find(s => s.sessionId === activeSessionId),
        [sessions, activeSessionId]
    );

    const activeLabel = activeSession
        ? formatSessionLabel(activeSession, sessions.indexOf(activeSession), sessions.length)
        : sessions.length === 0 ? 'No sessions yet' : 'Select session…';

    const handleSelect = useCallback((entry: SessionEntry) => {
        onSessionSelect(entry);
        setIsOpen(false);
    }, [onSessionSelect]);

    useEffect(() => {
        if (!isOpen) {
            return;
        }

        const handleClickOutside = (event: MouseEvent) => {
            if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };

        const handleEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setIsOpen(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleEscape);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleEscape);
        };
    }, [isOpen]);

    return (
        <div className="rcb-session-switcher">
            <div className="rcb-session-switcher-row">
                <div className="rcb-session-select-group" ref={rootRef}>
                    <span className="rcb-session-select-label">Session</span>
                    <div className={`rcb-session-select-wrap${isOpen ? ' rcb-session-select-wrap--open' : ''}`}>
                        <button
                            type="button"
                            className="rcb-session-select"
                            onClick={() => setIsOpen(prev => !prev)}
                            disabled={disabled || sessions.length === 0}
                            aria-haspopup="listbox"
                            aria-expanded={isOpen}
                            aria-label="Switch session"
                        >
                            {activeLabel}
                        </button>
                        <span className="rcb-session-select-chevron" aria-hidden="true">
                            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                                <path d="M2.5 4.5L6 8L9.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                        </span>
                        {isOpen && (
                            <ul className="rcb-session-dropdown-list" role="listbox" aria-label="Sessions">
                                {sessions.map((entry, i) => {
                                    const isActive = entry.sessionId === activeSessionId;
                                    return (
                                        <li key={entry.sessionId} role="presentation">
                                            <button
                                                type="button"
                                                role="option"
                                                aria-selected={isActive}
                                                className={`rcb-session-dropdown-item${isActive ? ' rcb-session-dropdown-item--active' : ''}`}
                                                onClick={() => handleSelect(entry)}
                                            >
                                                {formatSessionLabel(entry, i, sessions.length)}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                </div>
                <button
                    type="button"
                    className="rcb-session-new-btn"
                    onClick={onNewSession}
                    disabled={disabled}
                    title="Start a new session"
                    aria-label="Start a new session"
                >
                    <span className="rcb-session-new-btn-icon" aria-hidden="true">+</span>
                    New
                </button>
            </div>
        </div>
    );
};

export default SessionSwitcher;
