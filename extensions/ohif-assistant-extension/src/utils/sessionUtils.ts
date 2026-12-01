import { SessionEntry } from '../services/OHIFAssistantService/OHIFAssistantService';

export type SessionMessage = { role: string; content: string };

export function getReportId(entry: SessionEntry): string | null {
	try {
		const meta = entry.sessionMetaData ? JSON.parse(entry.sessionMetaData) : null;
		return meta?.report_id ?? null;
	} catch {
		return null;
	}
}

export function getLatestSessionEntry(sessions: SessionEntry[]): SessionEntry | null {
	if (!sessions.length) {
		return null;
	}

	return [...sessions].sort(
		(a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
	)[0];
}

export function mapHistoryMessages(
	raw: SessionMessage[]
): Array<{ content: string; sender: string }> {
	return raw.map(m => ({ content: m.content, sender: m.role === 'user' ? 'user' : 'bot' }));
}

export function parseSessionLoadMessages(
	rawMessages: Array<{ role: string; content: string; toolCalls?: unknown }> | undefined | null
): SessionMessage[] {
	if (!Array.isArray(rawMessages)) {
		return [];
	}

	return rawMessages
		.filter(m => typeof m.content === 'string' && m.content.trim() !== '' && !m.toolCalls)
		.map(m => ({ role: m.role, content: m.content }));
}
