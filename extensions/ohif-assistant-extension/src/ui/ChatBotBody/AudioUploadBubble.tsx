import React from 'react';
import './AudioUploadBubble.css';

interface Props {
	fileName: string;
	iconSrc?: string;
}

const AudioUploadBubble: React.FC<Props> = ({ fileName, iconSrc }) => (
	<div className="rcb-audio-upload-bubble">
		{iconSrc && (
			<img src={iconSrc} className="rcb-audio-bubble-icon" alt="Audio file" />
		)}
		<span className="rcb-audio-bubble-text">{fileName}</span>
	</div>
);

export default AudioUploadBubble;
