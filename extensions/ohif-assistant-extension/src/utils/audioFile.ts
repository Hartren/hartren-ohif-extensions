/**
 * The chat upload control is for dictation audio only. Doctors have picked a report (PDF, Word)
 * expecting it to be read; those files must not be sent for transcription.
 */

/** Extensions accepted as audio even when the browser reports no MIME type (or a video/* one). */
export const AUDIO_FILE_EXTENSIONS = [
	".wav", ".mp3", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".flac", ".webm", ".wma", ".aif", ".aiff", ".amr",
];

/** File picker filter: the same set isAudioFile accepts (a .webm recording may report video/webm). */
export const AUDIO_ACCEPT = ["audio/*", ...AUDIO_FILE_EXTENSIONS].join(",");

/** Shown in the chat when a picked file is not audio. */
export const NOT_AUDIO_MESSAGE =
	"Upload audio is for audio recordings only. To use an existing report, paste its text in the chat.";

/** Visible label on the control. */
export const UPLOAD_AUDIO_LABEL = "Upload audio";

/** Tooltip on the control. */
export const UPLOAD_AUDIO_TOOLTIP =
	"Upload an audio recording to transcribe. To use an existing report, paste its text in the chat.";

export function isAudioFile(file: Pick<File, "name" | "type"> | null | undefined): boolean {
	if (!file) {
		return false;
	}
	const type = (file.type || "").toLowerCase();
	if (type.startsWith("audio/")) {
		return true;
	}
	const name = (file.name || "").toLowerCase();
	return AUDIO_FILE_EXTENSIONS.some(ext => name.endsWith(ext));
}
