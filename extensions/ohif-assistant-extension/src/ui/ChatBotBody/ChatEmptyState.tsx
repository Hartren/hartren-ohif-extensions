import React from 'react';
import './ChatEmptyState.css';

const ChatEmptyState: React.FC = () => (
	<div className="rcb-chat-empty-state">
		<div className="rcb-chat-empty-icon" aria-hidden="true">
			<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
				<path
					d="M8 10h32a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H20l-8 6v-6H8a4 4 0 0 1-4-4V14a4 4 0 0 1 4-4z"
					stroke="currentColor"
					strokeWidth="2"
					strokeLinejoin="round"
				/>
				<circle cx="16" cy="23" r="2" fill="currentColor" />
				<circle cx="24" cy="23" r="2" fill="currentColor" />
				<circle cx="32" cy="23" r="2" fill="currentColor" />
			</svg>
		</div>
		<p className="rcb-chat-empty-title">No messages yet</p>
		<p className="rcb-chat-empty-subtitle">
			Say a finding, or give an instruction. You can also upload an audio file.
		</p>
	</div>
);

export default ChatEmptyState;
