import React from 'react';
import './ChatSessionSkeleton.css';

const SKELETON_ROWS = [
	{ sender: 'user', width: '72%' },
	{ sender: 'bot', width: '58%' },
	{ sender: 'user', width: '80%' },
	{ sender: 'bot', width: '48%' },
	{ sender: 'user', width: '65%' },
] as const;

const ChatSessionSkeleton: React.FC = () => (
	<div className="rcb-session-skeleton" aria-hidden="true">
		{SKELETON_ROWS.map((row, index) => (
			<div
				key={index}
				className={`rcb-session-skeleton-row rcb-session-skeleton-row--${row.sender}`}
			>
				{row.sender === 'bot' && <div className="rcb-session-skeleton-avatar" />}
				<div
					className="rcb-session-skeleton-bubble"
					style={{ width: row.width }}
				/>
				{row.sender === 'user' && <div className="rcb-session-skeleton-avatar" />}
			</div>
		))}
	</div>
);

export default ChatSessionSkeleton;
