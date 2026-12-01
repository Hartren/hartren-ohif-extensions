import React, {
	useState,
	useLayoutEffect,
	useEffect,
	ClipboardEvent,
	ChangeEvent,
	KeyboardEvent,
	RefObject,
	MouseEvent,
	SetStateAction,
	Dispatch,
	Fragment,
} from "react";

import { fitComposer, isImeEnter, observeComposer, revealCaret, COMPOSER_MIN_ROWS } from "../../utils/composerAutoGrow";
import { useSettings, useStyles } from "../../context";
import fileAttachmentIcon from "../../assets/file_attachment_icon.svg";

import "./ChatBotInput.css";

/**
 * Contains chat input field for user to enter messages.
 * 
 * @param inputRef reference to the textarea
 * @param textAreaDisabled boolean indicating if textarea is disabled
 * @param textAreaSensitveMode boolean indicating is textarea is in sensitve mode
 * @param inputLength current length of input in text area
 * @param setInputLength sets the input length to reflect character count & limit
 * @param handleSubmit handles submission of user input
 * @param hasFlowStarted boolean indicating if flow has started
 * @param setHasFlowStarted sets whether the flow has started
 * @param buttons list of buttons to render in the chat input
 */
const ChatBotInput = ({
	inputRef,
	textAreaDisabled,
	inputLength,
	setInputLength,
	handleSubmit,
	hasFlowStarted,
	setHasFlowStarted,
	attachButton,
	trailingButtons,
	selectedAudioFile,
	onAudioFileRemove,
	initialValue = "",
	onValueChange,
}: {
	inputRef: RefObject<HTMLTextAreaElement | HTMLInputElement>;
	textAreaDisabled: boolean;
	inputLength: number;
	setInputLength: Dispatch<SetStateAction<number>>;
	handleSubmit: () => Promise<void>
	hasFlowStarted: boolean;
	setHasFlowStarted: Dispatch<SetStateAction<boolean>>;
	attachButton?: JSX.Element | null;
	trailingButtons: JSX.Element[];
	selectedAudioFile: File | null;
	onAudioFileRemove: () => void;
	/** Unsent text to start with, e.g. what was typed before the chat was closed. */
	initialValue?: string;
	/** Called with the text after every change, so it can be kept while the chat is closed. */
	onValueChange?: (value: string) => void;
}) => {

	// handles settings for bot
	const { settings } = useSettings();

	// handles styles for bot
	const { styles } = useStyles();

	// tracks if chat input is focused
	const [isFocused, setIsFocused] = useState<boolean>(false);

	// styles for text area
	const textAreaStyle: React.CSSProperties = {
		boxSizing: "border-box", // min/max height are whole lines incl. padding and border
		...styles.chatInputAreaStyle,
	};

	// styles for focused text area
	const textAreaFocusedStyle: React.CSSProperties = {
		outline: !textAreaDisabled ? "none" : "",
		boxShadow: !textAreaDisabled ? `0 0 5px ${settings.general?.primaryColor}` : "",
		boxSizing: "border-box", // min/max height are whole lines incl. padding and border
		...styles.chatInputAreaStyle, // by default inherit the base style for input area
		...styles.chatInputAreaFocusedStyle,
	};

	// styles for disabled text area
	const textAreaDisabledStyle: React.CSSProperties = {
		cursor: `url(${settings.general?.actionDisabledIcon}), auto`,
		caretColor: "transparent",
		boxSizing: "border-box", // min/max height are whole lines incl. padding and border
		...styles.chatInputAreaStyle, // by default inherit the base style for input area
		...styles.chatInputAreaDisabledStyle,
	};

	// styles for character limit
	const characterLimitStyle: React.CSSProperties = {
		color: "var(--rpt-muted)",
		...styles.characterLimitStyle
	};

	// styles for character limit reached
	const characterLimitReachedStyle: React.CSSProperties = {
		color: "#ff0000",
		...styles.characterLimitReachedStyle
	};

	// styles for input placeholder
	const placeholder = textAreaDisabled
		? settings.chatInput?.disabledPlaceholderText
		: selectedAudioFile
			? "Audio file selected - click send to transcribe"
			: settings.chatInput?.enabledPlaceholderText;

	// Two lines to start, grow with the text, then scroll. Refit after every change, including the
	// clear after a send (inputLength goes back to 0) and a change of placeholder or disabled state.
	const refit = () => fitComposer(inputRef.current as HTMLTextAreaElement | null);
	useLayoutEffect(() => {
		refit();
	}, [inputLength, textAreaDisabled, placeholder]);

	// Refit when the box is first laid out or its width changes (panel opened again, phone rotated),
	// so text kept while the panel was closed shows at its full height.
	useEffect(() => observeComposer(inputRef.current as HTMLTextAreaElement | null, refit), []);

	/**
	 * After a paste, grow the box and keep the end of the pasted text in view, so it is obvious the
	 * whole paste landed.
	 */
	const handlePaste = (_event: ClipboardEvent<HTMLTextAreaElement>) => {
		const el = inputRef.current as HTMLTextAreaElement | null;
		const settle = () => {
			fitComposer(el);
			revealCaret(el);
		};
		if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
			window.requestAnimationFrame(settle);
		} else {
			setTimeout(settle, 0);
		}
	};

	/**
	 * Handles focus event on chat input.
	 */
	const handleFocus = () => {
		if (textAreaDisabled) {
			return;
		}
		setIsFocused(true);
	};

	/**
	 * Handles blur event on chat input.
	 */
	const handleBlur = () => {
		setIsFocused(false);
	};

	/**
	 * Handles keyboard events and proceeds to submit user input if enter button is pressed.
	 * 
	 * @param event keyboard event
	 */
	const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
		if (event.key === "Enter") {
			// Enter that confirms an IME composition (Japanese, Chinese, ...) is not a send. Safari
			// reports isComposing as false on that Enter, so keyCode 229 is checked too.
			if (isImeEnter(event)) {
				return;
			}
			if (event.shiftKey) {
				if (!settings.chatInput?.allowNewline) {
					event.preventDefault();
				}
				return;
			}
			event.preventDefault();
			void handleSubmit();
		}
	};

	/**
	 * Handles textarea value changes.
	 * 
	 * @param event textarea change event
	 */
	const handleTextAreaValueChange = (event: ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => {
		if (textAreaDisabled && inputRef.current) {
			// prevent input and keep current value
			inputRef.current.value = "";
			return;
		}

		if (inputRef.current) {
			const characterLimit = settings.chatInput?.characterLimit
			/*
			* @params allowNewline Boolean
			* allowNewline [true] Allow input values to contain line breaks '\n'
			* allowNewline [false] Replace \n with a space
			* */
			const allowNewline = settings.chatInput?.allowNewline
			const newInput = allowNewline ? event.target.value : event.target.value.replace(/\n/g, " ");
			if (characterLimit != null && characterLimit >= 0 && newInput.length > characterLimit) {
				inputRef.current.value = newInput.slice(0, characterLimit);
			} else {
				inputRef.current.value = newInput
			}
			setInputLength(inputRef.current.value.length);
			fitComposer(inputRef.current as HTMLTextAreaElement);
			// Saved on every keystroke (memory only), so closing the chat keeps the unsent text.
			onValueChange?.(inputRef.current.value);
		}
	};

	return (
		<div
			onMouseDown={(event: MouseEvent) => {
				event.stopPropagation();
				// checks if user is interacting with chatbot for the first time
				if (!hasFlowStarted && settings.general?.flowStartTrigger === "ON_CHATBOT_INTERACT") {
					setHasFlowStarted(true);
				}
			}}
			style={styles.chatInputContainerStyle}
			className="rcb-chat-input"
		>
			{selectedAudioFile && (
				<div className="rcb-audio-file-chip">
					<img src={fileAttachmentIcon} className="rcb-audio-chip-icon" alt="Attached file" />
					<span className="rcb-audio-chip-name">{selectedAudioFile.name}</span>
					<button
						type="button"
						className="rcb-audio-chip-remove"
						onMouseDown={(event: MouseEvent) => {
							event.preventDefault();
							onAudioFileRemove();
						}}
						title="Remove selected audio file"
					>
						×
					</button>
				</div>
			)}

			{/* The text box takes the full width; Upload audio and Send sit on a row under it. */}
			<textarea
				ref={inputRef as RefObject<HTMLTextAreaElement>}
				style={textAreaDisabled
					? textAreaDisabledStyle
					: (isFocused ? textAreaFocusedStyle : textAreaStyle)}
				rows={COMPOSER_MIN_ROWS}
				className="rcb-chat-input-textarea"
				placeholder={placeholder}
				defaultValue={initialValue}
				aria-label="Message the Assistant"
				onChange={handleTextAreaValueChange}
				onPaste={handlePaste}
				onKeyDown={handleKeyDown}
				onFocus={handleFocus}
				onBlur={handleBlur}
			/>

			<div className="rcb-chat-input-actions">
				{attachButton && (
					<div className="rcb-chat-input-leading">
						{attachButton}
					</div>
				)}

				<div className="rcb-chat-input-trailing">
					{trailingButtons?.map((button: JSX.Element, index: number) =>
						<Fragment key={index}>{button}</Fragment>
					)}
					{settings.chatInput?.showCharacterCount
						&& settings.chatInput?.characterLimit != null
						&& settings.chatInput?.characterLimit > 0
						&&
						<div
							className="rcb-chat-input-char-counter"
							style={inputLength >= settings.chatInput?.characterLimit
								? characterLimitReachedStyle
								: characterLimitStyle
							}
						>
							{inputLength}/{settings.chatInput?.characterLimit}
						</div>
					}
				</div>
			</div>
		</div>
	);
};

export default ChatBotInput;