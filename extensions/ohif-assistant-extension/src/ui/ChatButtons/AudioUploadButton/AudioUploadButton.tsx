import React, { ChangeEvent, MouseEvent, useRef } from "react";
import {
	AUDIO_ACCEPT,
	isAudioFile,
	UPLOAD_AUDIO_LABEL,
	UPLOAD_AUDIO_TOOLTIP,
} from "../../../utils/audioFile";
import "./AudioUploadButton.css";

/** Waveform glyph: says "audio" instead of a generic attachment or upload arrow. */
const WaveformIcon = () => (
	<svg
		className="rcb-audio-upload-icon"
		data-icon="waveform"
		width="16"
		height="16"
		viewBox="0 0 24 24"
		aria-hidden="true"
		focusable="false"
	>
		<path
			d="M3 10v4M7 7v10M11 4v16M15 8v8M19 10v4"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
		/>
	</svg>
);

const AudioUploadButton = ({
	onFileSelect,
	onRejectFile,
	disabled,
}: {
	onFileSelect: (file: File) => void;
	/** Called instead of onFileSelect when the picked file is not audio (e.g. a PDF or Word report). */
	onRejectFile?: (file: File) => void;
	disabled?: boolean;
}) => {
	const fileInputRef = useRef<HTMLInputElement>(null);

	const handleTriggerFileSelect = (event: MouseEvent) => {
		event.preventDefault();
		if (disabled) {
			return;
		}
		fileInputRef.current?.click();
	};

	const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
		const file = event.target.files?.[0];
		if (file) {
			if (isAudioFile(file)) {
				onFileSelect(file);
			} else {
				onRejectFile?.(file);
			}
		}
		// Reset input so selecting the same file again still triggers onChange.
		event.target.value = "";
	};

	return (
		<>
			<input
				ref={fileInputRef}
				type="file"
				accept={AUDIO_ACCEPT}
				className="rcb-audio-upload-input"
				onChange={handleFileChange}
				data-testid="audio-upload-input"
			/>
			<button
				type="button"
				className="rcb-audio-upload-btn"
				onMouseDown={handleTriggerFileSelect}
				// Enter or Space (a click with no pointer, detail 0) opens the picker too.
				onClick={(event: MouseEvent) => {
					if (event.detail === 0) {
						handleTriggerFileSelect(event);
					}
				}}
				disabled={disabled}
				title={UPLOAD_AUDIO_TOOLTIP}
				aria-label={UPLOAD_AUDIO_LABEL}
			>
				<WaveformIcon />
				<span className="rcb-audio-upload-label">{UPLOAD_AUDIO_LABEL}</span>
			</button>
		</>
	);
};

export default AudioUploadButton;
