// Adapted from React ChatBotify v1 (https://github.com/tjtanjin/react-chatbotify), MIT License,
// Copyright (c) 2023 Tan Jin. See THIRD_PARTY_NOTICES.md.
import React, { useEffect, useState, useRef, MouseEvent, useMemo, useCallback, Fragment } from "react";

import ChatBotBody from "../ChatBotBody/ChatBotBody";
import ChatBotInput from "../ChatBotInput/ChatBotInput";
import AudioUploadBubble from "../ChatBotBody/AudioUploadBubble";
import SessionSwitcher from "../SessionSwitcher/SessionSwitcher";
import { getReportId, mapHistoryMessages } from "../../utils/sessionUtils";
import { SessionEntry } from "../../services/OHIFAssistantService/OHIFAssistantService";

import { isChatBotVisible, isDesktop } from "../../utils/displayChecker";
import { parseMarkupMessage } from "../../utils/markupParser";
import {
	createSendButton,
	createAudioUploadButton,
	getButtonConfig
} from "../../utils/buttonBuilder";
import { Button } from "../../utils/constants";
import { Message } from "../../utils/types";

import { useSettings, useStyles, useMessages } from '../../context';
import "./ChatBotContainer.css";
import { errorLabel } from '../../utils/errorLabel';
import { reviseUserBubble, userMessageOf } from '../../utils/reviseUserBubble';
import AssistantHelp from "../AssistantHelp/AssistantHelp";
import { NOT_AUDIO_MESSAGE } from '../../utils/audioFile';
import { AssistantWelcome } from "../AssistantWidget/AssistantWidgetParts";
import "../AssistantWidget/assistantWidget.css";

/** Plain text of each user bubble, spaces collapsed (uploads and other elements have none). */
const userTexts = (bubbles: Array<{ sender: string; content: unknown }>) =>
	bubbles
		.filter(m => m.sender === 'user' && typeof m.content === 'string')
		.map(m => (m.content as string).replace(/\s+/g, ' ').trim())
		.filter(text => text.length > 0);

/**
 * True when `server` has a user turn that `shown` does not: its user texts are not all found in
 * `shown`'s, in the same order. A server turn may be several shown lines sent together (spoken
 * lines, or text typed while a reply was pending, are sent as one turn). Extra lines shown only
 * here (a send still on its way, a local notice) do not count.
 */
export function hasUnshownUserTurn(
	server: Array<{ sender: string; content: unknown }>,
	shown: Array<{ sender: string; content: unknown }>,
): boolean {
	const shownTexts = userTexts(shown);
	let at = 0;
	for (const text of userTexts(server)) {
		let matchedEnd = -1;
		for (let start = at; start < shownTexts.length && matchedEnd < 0; start++) {
			let joined = '';
			for (let end = start; end < shownTexts.length; end++) {
				joined = joined ? `${joined} ${shownTexts[end]}` : shownTexts[end];
				if (joined === text) {
					matchedEnd = end;
					break;
				}
				if (joined.length >= text.length) {
					break;
				}
			}
		}
		if (matchedEnd < 0) {
			return true;
		}
		at = matchedEnd + 1;
	}
	return false;
}

/** A switch from one session to a different one (not the first session, and not a clear). */
function isOtherSession(shown: string | null, next: string | null): boolean {
	return shown !== null && next !== null && shown !== next;
}

const ChatBotContainer = ({ servicesManager }) => {

	// handles setting of settings for the chat bot
	const { settings, setSettings } = useSettings();
	const { ohifAssistantService, assistantStateService } = servicesManager.services;
	// handles setting of styles for the chat bot
	const { styles } = useStyles();

	// handles messages between user and the chat bot
	const { messages, setMessages } = useMessages();

	// Closing the chat unmounts this panel. What it showed and the unsent text are kept by the
	// service for this study and session; ChatBot starts from those bubbles, and this from the text.
	const [initialDraft] = useState<string>(() => ohifAssistantService.getChatTranscript?.()?.draft ?? "");
	const restoredRef = useRef<boolean>(messages.length > 0);
	// How many bubbles were restored, to pick up lines the service kept between render and attach.
	const restoredCountRef = useRef<number>(messages.length);
	// The latest bubbles, for the unmount cleanup (state is gone by then).
	const messagesRef = useRef<Message[]>(messages);
	messagesRef.current = messages;
	// The bot reply being typed out, with its full text, so closing the chat mid-reply keeps all of it.
	const streamingRef = useRef<{
		message: Message;
		fullText: string;
		intervalId: ReturnType<typeof setInterval> | null;
		finish: () => void;
	} | null>(null);
	// The study the bubbles on screen belong to (the viewer can open another study without a reload).
	const transcriptStudyRef = useRef<string>(ohifAssistantService.getClientId());
	// references chat body for auto-scrolling
	const chatBodyRef = useRef<HTMLDivElement>(null);

	// references textarea for user input
	const inputRef = useRef<HTMLTextAreaElement | HTMLInputElement>(null);

	// references a temporarily stored user input for use in attribute params
	const paramsInputRef = useRef<string>("");

	// tracks if chat bot is streaming messages
	const isBotStreamingRef = useRef<boolean>(false);

	// checks if voice should be toggled back on after a user input
	const keepVoiceOnRef = useRef<boolean>(false);

	// tracks if flow has started
	const [hasFlowStarted, setHasFlowStarted] = useState<boolean>(true);

	const [unreadCount, setUnreadCount] = useState<number>(0);

	// tracks if audio is toggled on
	const [audioToggledOn, setAudioToggledOn] = useState<boolean>(false);

	// tracks if voice is toggled on
	const [voiceToggledOn, setVoiceToggledOn] = useState<boolean>(false);

	// tracks selected audio file for transcription
	const [selectedAudioFile, setSelectedAudioFile] = useState<File | null>(null);

	// tracks available sessions for this study and the currently active one
	const [sessions, setSessions] = useState<SessionEntry[]>([]);
	// The list as last rendered, for event handlers subscribed once.
	const sessionsRef = useRef<SessionEntry[]>(sessions);
	sessionsRef.current = sessions;
	const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
	// The session the bubbles on screen belong to, for event handlers subscribed once.
	const activeSessionRef = useRef<string | null>(activeSessionId);
	activeSessionRef.current = activeSessionId;

	// tracks if textarea is disabled
	const [textAreaDisabled, setTextAreaDisabled] = useState<boolean>(true);
	// tracks if a session switch / resume is loading messages
	const [isLoadingSession, setIsLoadingSession] = useState<boolean>(false);

	// tracks whether user is scrolling chat
	const [isScrolling, setIsScrolling] = useState<boolean>(false);

	// tracks scroll height
	const [chatScrollHeight, setChatScrollHeight] = useState<number>(0);

	// tracks typing state of chat bot
	const [isBotTyping, setIsBotTyping] = useState<boolean>(false);

	// tracks block timeout if transition is interruptable
	const [timeoutId, setTimeoutId] = useState<ReturnType<typeof setTimeout>>();

	// tracks length of input
	const [inputLength, setInputLength] = useState<number>(initialDraft.length);

	// tracks view port height and width (for auto-resizing on mobile view)
	const [viewportHeight, setViewportHeight] = useState<number>(window.visualViewport?.height as number
		|| window.innerHeight);

	// buttons to shown in header, chat input and footer
	const [chatInputButtons, setChatInputButtons] = useState<Array<JSX.Element>>([]);
	const [attachInputButton, setAttachInputButton] = useState<JSX.Element | null>(null);
	const [headerButtons, setHeaderButtons] = useState<Array<JSX.Element>>([]);

	// adds listeners on settings change
	useEffect(() => {
		setTextAreaDisabled(settings.chatInput?.disabled as boolean);
		setAudioToggledOn(settings.audio?.defaultToggledOn as boolean);
		setVoiceToggledOn(settings.voice?.defaultToggledOn as boolean);

		if (inputRef.current) {
			inputRef.current.focus();
		}

		// Clear legacy local chat history — messages now load from backend sessions only.
		if (settings.chatHistory?.storageKey) {
			sessionStorage.removeItem(settings.chatHistory.storageKey);
		}
	}, [settings]);


	// used to handle virtualkeyboard api (if supported on browser)
	useEffect(() => {
		// if is desktop or is embedded bot, nothing to resize
		if (isDesktop || settings.general?.embedded) {
			return;
		}

		if (navigator.virtualKeyboard) {
			navigator.virtualKeyboard.overlaysContent = true;
			navigator.virtualKeyboard.addEventListener("geometrychange", (event) => {
				if (!event.target) {
					return;
				}

				const { x, y, width, height } = (event.target as VirtualKeyboard).boundingRect;
				// width does not need adjustments so only height is adjusted
				if (x == 0 && y == 0 && width == 0 && height == 0) {
					// delay added as it takes time for keyboard to appear and resize the viewport height
					setTimeout(() => {
						setViewportHeight(window.visualViewport?.height as number);
					}, 101);

					// a second check added in case device lags and needs a later resizing
					setTimeout(() => {
						if (viewportHeight != window.visualViewport?.height as number) {
							setViewportHeight(window.visualViewport?.height as number);
						}
					}, 1001);
				} else {
					// delay added as it takes time for keyboard to disappear and resize the viewport height
					setTimeout(() => {
						setViewportHeight(window.visualViewport?.height as number - height);
					}, 101);
				}
			});
		}
	}, [])

	useEffect(() => {
		if (settings.isOpen) {
			setViewportHeight(window.visualViewport?.height as number);
		}

		if (isDesktop) {
			return;
		}

		// The page itself never scrolls (the layout is sized to the screen), so the window is not
		// scrolled here when the chat opens or closes: doing so made the viewer jump on phones.
		// Only the visible height is followed, for the on-screen keyboard.
		const handleResize = () => {
			setViewportHeight(window.visualViewport?.height as number);
		}

		if (settings.isOpen) {
			window.visualViewport?.addEventListener("resize", handleResize);
		}

		return () => window.visualViewport?.removeEventListener("resize", handleResize);
	}, [settings.isOpen]);


	/**
	 * Modifies botoptions to open/close the chat window.
	 *
	 * @param isOpen boolean indicating whether to open/close the chat window
	 */
	const openChat = useCallback((isOpen: boolean) => {
		setSettings({ ...settings, isOpen });
	}, [settings, setSettings]);

	/**
	 * Injects a message at the end of the messages array.
	 *
	 * @param content message content to inject
	 * @param sender sender of the message, defaults to bot
	 * @param options optional flags: `disableStreaming` bypasses simulated streaming for this message
	 *
	 * NOTE: The third parameter was previously a `completeEvt` callback. That
	 * signature has been removed. If streaming completion callbacks are needed
	 * in future, they should be added as a named key in `options`.
	 */
	const injectMessage = useCallback(async (
		content: string | JSX.Element,
		sender = "bot",
		options: { disableStreaming?: boolean; turnId?: number } = {}
	) => {
		const message = {
			content: content,
			sender: sender === 'system' ? "bot" : sender,
			// A spoken turn's bubble keeps its turn id, so a resend revises this bubble.
			...(typeof options.turnId === "number" ? { turnId: options.turnId } : {}),
		};

		// Empty text (successful tool-only with no fallback, or an end-of-turn
		// published on destroy) must still clear the typing dots, but not add a bubble.
		if (typeof message.content === "string" && message.content.trim() === "") {
			setIsBotTyping(false);
			return;
		}

		const isBotStream = typeof message.content === "string"
			&& message.sender === "bot" && settings?.botBubble?.simStream
			&& !options.disableStreaming;
		const isUserStream = typeof message.content === "string"
			&& message.sender === "user" && settings?.userBubble?.simStream;

		if (isBotStream) {
			const streamSpeed = settings.botBubble?.streamSpeed as number;
			const useMarkup = settings.botBubble?.dangerouslySetInnerHtml as boolean;
			await simulateStream(message, streamSpeed, useMarkup);

		} else if (isUserStream) {
			setMessages((prevMessages) => [...prevMessages, message]);
		} else {
			setMessages((prevMessages) => [...prevMessages, message]);
		}
		setIsBotTyping(false);
	}, [settings, audioToggledOn]);

	/**
	 * Simulates the streaming of a message from the bot.
	 *
	 * @param message message to stream
	 * @param streamSpeed speed to stream the message
	 * @param useMarkup boolean indicating whether markup is used
	 */
	const simulateStream = async (message: Message, streamSpeed: number, useMarkup: boolean) => {
		// stop bot typing when simulating stream
		setIsBotTyping(false);

		// A reply still typing out is shown in full first: two typewriters must never share the chat.
		const running = streamingRef.current;
		if (running) {
			running.message.content = running.fullText;
			setMessages(prev => [...prev]);
			running.finish();
		}

		// set an initial empty message to be used for streaming
		setMessages(prevMessages => [...prevMessages, message]);
		isBotStreamingRef.current = true

		// initialize default message to empty with stream index position 0
		let streamMessage = message.content as string | string[];
		if (useMarkup) {
			streamMessage = parseMarkupMessage(streamMessage as string);
		}
		let streamIndex = 0;
		const endStreamIndex = streamMessage.length;
		const fullText = message.content as string;
		message.content = "";

		const simStreamDoneTask: Promise<void> = new Promise(resolve => {
			const stream = { message, fullText, intervalId: null as ReturnType<typeof setInterval> | null, finish: () => {} };
			stream.finish = () => {
				if (stream.intervalId !== null) {
					clearInterval(stream.intervalId);
					stream.intervalId = null;
				}
				if (streamingRef.current === stream) {
					streamingRef.current = null;
				}
				resolve();
			};
			streamingRef.current = stream;
			const intervalId = setInterval(() => {
				// consider streaming done once end index is reached or exceeded
				// when streaming is done, remove task and resolve the promise
				if (streamIndex >= endStreamIndex) {
					stream.finish();
					return;
				}

				setMessages((prevMessages) => {
					const updatedMessages = [...prevMessages];
					const i = updatedMessages.lastIndexOf(message);
					if (i >= 0) {
						const character = streamMessage[streamIndex];
						if (character) {
							message.content += character;
							updatedMessages[i] = message;
						}
						streamIndex++;
					}
					return updatedMessages;
				});
			}, streamSpeed);
			stream.intervalId = intervalId;
		});

		await simStreamDoneTask;
		// A newer reply may have taken over the chat while this one was finished early; it is still streaming.
		if (streamingRef.current === null) {
			isBotStreamingRef.current = false;
		}
	};

	/**
	 *  Streams data into the last message at the end of the messages array with given type.
	 *
	 * @param content message content to inject
	 * @param sender sender of the message, defaults to bot
	 */
	const streamMessage = useCallback(async (content: string | JSX.Element, sender = "bot") => {
		const message = { content: content, sender: sender };

		// if has no stream yet, add an initial message and set streaming to true
		if (!isBotStreamingRef.current) {
			setIsBotTyping(false);
			setMessages(prevMessages => [...prevMessages, message]);
			isBotStreamingRef.current = true;
			return;
		}

		setMessages((prevMessages) => {
			const updatedMessages = [...prevMessages];

			for (let i = updatedMessages.length - 1; i >= 0; i--) {
				if (updatedMessages[i].sender === sender && typeof updatedMessages[i].content === typeof content) {
					updatedMessages[i] = message;
					break;
				}
			}

			return updatedMessages;
		});
	}, [])

	/**
	 * Handles toggling of voice.
	 *
	 * @param event mouse event
	 */
	const handleToggleVoice = useCallback(() => {
		if (inputRef.current?.disabled) {
			return;
		}
		setVoiceToggledOn(prev => !prev);
	}, []);

	const handleAudioFileSelect = useCallback((file: File) => {
		setSelectedAudioFile(file);
	}, []);

	// A report (PDF, Word, ...) picked in the audio control: explain, and do not upload it.
	const handleNonAudioFile = useCallback(() => {
		injectMessage(NOT_AUDIO_MESSAGE, "bot", { disableStreaming: true });
	}, [injectMessage]);

	const handleAudioFileRemove = useCallback(() => {
		setSelectedAudioFile(null);
	}, []);

	/**
	 * Handles action input from the user which includes text, files and emoji.
	 *
	 * @param userInput input provided by the user
	 * @param sendUserInput boolean indicating if user input should be sent as a message into the chat window
	 */
	const handleActionInput = useCallback(async (userInput: string, sendUserInput = true) => {
		clearTimeout(timeoutId);
		userInput = userInput.trim();
		paramsInputRef.current = userInput;

		if (userInput === "") {
			return;
		}

		// Add user message to messages array
		if (sendUserInput) {
			await injectMessage(userInput, "user");
		}

		if (chatBodyRef.current) {
			chatBodyRef.current.scrollTop = chatBodyRef.current.scrollHeight;
		}

		if (inputRef.current) {
			inputRef.current.value = "";
		}
		ohifAssistantService.saveChatDraft?.("");

		if (settings.chatInput?.blockSpam) {
			setTextAreaDisabled(true);
		}

		keepVoiceOnRef.current = voiceToggledOn;

		setTimeout(() => {
			setIsBotTyping(true);
		}, 400);

		setTimeout(async () => {
			// Always call addMessage. The service's hidden-window guard drops a
			// send that lands while the iframe is still hidden; after return,
			// this is how the first typed message rebuilds the agent.
			ohifAssistantService.addMessage(userInput);
			setTextAreaDisabled(false);
		}, settings.chatInput?.botDelay);
	}, [timeoutId, voiceToggledOn, settings, injectMessage, streamMessage, openChat,
	]);

	const chatEmpty = !isLoadingSession && !isBotTyping
		&& messages.filter((message) => message.sender !== "system").length === 0;
	const onWelcomePick = useCallback((text: string) => {
		handleActionInput(text);
	}, [handleActionInput]);

	const handleAudioUpload = useCallback(async () => {
		if (!selectedAudioFile) {
			return;
		}

		const fileToProcess = selectedAudioFile;
		setSelectedAudioFile(null);
		setTextAreaDisabled(true);

		setMessages(prev => [
			...prev,
			{
				content: (
					<AudioUploadBubble
						fileName={fileToProcess.name}
						iconSrc={settings.audio?.icon}
					/>
				),
				sender: "user",
				type: "audioPlaceholder",
			},
		]);

		setIsBotTyping(true);

		const removeAudioPlaceholder = () => {
			setMessages(prev => prev.filter(m => m.type !== "audioPlaceholder"));
		};

		const replaceAudioPlaceholderWithTranscript = (transcript: string) => {
			setMessages(prev => {
				const placeholderIndex = prev.findIndex(m => m.type === "audioPlaceholder");
				if (placeholderIndex === -1) {
					return [...prev, { content: transcript, sender: "user" }];
				}
				const updated = [...prev];
				updated[placeholderIndex] = { content: transcript, sender: "user" };
				return updated;
			});
		};

		try {
			const transcript = (await ohifAssistantService.transcribeAudio(fileToProcess)).trim();

			if (!transcript) {
				removeAudioPlaceholder();
				await injectMessage("No speech detected in the audio file.", "bot");
				return;
			}

			replaceAudioPlaceholderWithTranscript(transcript);
			await handleActionInput(transcript, false);
		} catch (error) {
			console.error("Audio transcription failed:", errorLabel(error));
			removeAudioPlaceholder();
			await injectMessage("Sorry, transcription failed. Please try again.", "bot");
		} finally {
			setIsBotTyping(false);
			setTextAreaDisabled(false);
		}
	}, [selectedAudioFile, injectMessage, ohifAssistantService, handleActionInput, settings, setMessages]);

	// While mounted, this panel (not the service) records replies and spoken text. Lines the service
	// kept after the bubbles were restored and before this ran are added here once.
	// On unmount: a reply still being typed out is saved in full (not the part shown so far), and its
	// typing timer is stopped.
	useEffect(() => {
		const detach = ohifAssistantService.attachChatPanel?.();
		const kept = ohifAssistantService.getChatTranscript?.()?.messages;
		const restoredCount = restoredCountRef.current;
		if (kept && kept.length > restoredCount) {
			const late = kept.slice(restoredCount);
			setMessages(prev => [...prev, ...late]);
		}
		return () => {
			detach?.();
			const stream = streamingRef.current;
			if (stream) {
				const full = { ...stream.message, content: stream.fullText };
				const latest = messagesRef.current;
				const index = latest.lastIndexOf(stream.message);
				const saved = index >= 0
					? latest.map((m, i) => (i === index ? full : m))
					: [...latest, full];
				stream.finish();
				ohifAssistantService.saveChatMessages?.(saved);
			}
		};
	}, [ohifAssistantService]);

	// injectMessage is in deps so the subscription is refreshed whenever streaming
	// settings change — prevents stale closures from injecting with outdated settings.
	// Spoken text uses the same injectMessage(..., "user") path as a typed send.
	useEffect(() => {
		const { unsubscribe } = assistantStateService.subscribe(
			assistantStateService.EVENTS.AI_RESPONDED,
			(aiResponse) => {
				// A late reply to a turn of another study or session never shows here.
				if (ohifAssistantService.isReplyForOpenChat?.() === false) {
					setIsBotTyping(false);
					return;
				}
				injectMessage(aiResponse, "bot");
			}
		);

		const userEvent = assistantStateService.EVENTS.USER_MESSAGE;
		const userSubscription = userEvent
			? assistantStateService.subscribe(userEvent, (payload: unknown) => {
				const { text, turnId } = userMessageOf(payload);
				injectMessage(text, "user", { turnId });
			})
			: null;
		// A spoken turn resent with clearLast replaces its own bubble instead of adding one.
		const revisedEvent = assistantStateService.EVENTS.USER_MESSAGE_REVISED;
		const revisedSubscription = revisedEvent
			? assistantStateService.subscribe(revisedEvent, (revision: { turnId?: number; previous?: string; text?: string }) => {
				const text = typeof revision?.text === "string" ? revision.text.trim() : "";
				if (!text) {
					return;
				}
				setMessages(prev => reviseUserBubble(prev, revision ?? {}, text));
			})
			: null;

		return () => {
			unsubscribe();
			userSubscription?.unsubscribe();
			revisedSubscription?.unsubscribe();
		};
	}, [injectMessage]);

	/**
	 * Maps backend message history (role/content) into chat bubbles.
	 */
	const injectSessionHistory = useCallback(
		(messages: Array<{ role: string; content: string }>) => {
			setMessages(prev => [...prev, ...mapHistoryMessages(messages)]);
		},
		[setMessages]
	);

	// Subscribe to SESSION_HISTORY_LOADED and also check for messages that
	// arrived before this component mounted (service stores them as pending).
	useEffect(() => {
		const pending = ohifAssistantService.getPendingHistoryMessages();
		if (restoredRef.current) {
			// Reopened: the kept bubbles already include that history and everything after it.
			ohifAssistantService.clearPendingHistoryMessages();
			setActiveSessionId(ohifAssistantService.getSessionId() ?? null);
		} else if (pending) {
			ohifAssistantService.clearPendingHistoryMessages();
			setMessages(mapHistoryMessages(pending));
			setActiveSessionId(ohifAssistantService.getSessionId() ?? null);
		}

		const { unsubscribe: unsubHistory } = assistantStateService.subscribe(
			assistantStateService.EVENTS.SESSION_HISTORY_LOADED,
			(messages: Array<{ role: string; content: string }>) => {
				ohifAssistantService.clearPendingHistoryMessages();
				injectSessionHistory(messages);
				// Keep dropdown in sync with the auto-started session
				setActiveSessionId(ohifAssistantService.getSessionId() ?? null);
			}
		);

		// When user switches sessions (or starts a new one), replace messages and update dropdown.
		const { unsubscribe: unsubSwitched } = assistantStateService.subscribe(
			assistantStateService.EVENTS.ACTIVE_SESSION_CHANGED,
			({ sessionId, messages }: { sessionId: string | null; messages: Array<{ role: string; content: string }> }) => {
				const mapped = mapHistoryMessages(messages);
				const study = ohifAssistantService.getClientId();
				if (study !== transcriptStudyRef.current) {
					// Another study: none of the previous study's bubbles or unsent text stay on screen.
					transcriptStudyRef.current = study;
					setMessages(mapped);
					if (inputRef.current) {
						inputRef.current.value = "";
					}
					setInputLength(0);
				} else if (mapped.length > 0 || isOtherSession(activeSessionRef.current, sessionId)) {
					// Another session of this study (e.g. Reporting's New report) shows its own
					// history, even an empty one: the previous session's bubbles do not stay.
					// Empty history for the first session is skipped, so it doesn't wipe the
					// user's in-flight message.
					setMessages(mapped);
				}
				setActiveSessionId(sessionId);
				setIsLoadingSession(false);
				// A session started outside the chat (Reporting's New report) is not
				// in the list yet: read the list again so the switcher shows it.
				if (sessionId) {
					if (!sessionsRef.current.some(entry => entry.sessionId === sessionId)) {
						void Promise.resolve(ohifAssistantService.fetchSessions(ohifAssistantService.getClientId()))
							.then(list => {
								if (Array.isArray(list)) {
									setSessions(list);
								}
							})
							.catch(() => undefined);
					}
				}
			}
		);

		return () => {
			unsubHistory();
			unsubSwitched();
		};
	}, [injectSessionHistory, setMessages]);

	// Fetch sessions and select the latest session on mount.
	useEffect(() => {
		const init = async () => {
			const clientId = ohifAssistantService.getClientId();
			// Another study than the open session's: start from this study's sessions, not that one.
			ohifAssistantService.forgetSessionOfOtherStudy(clientId);
			const hasPendingHistory = !!ohifAssistantService.getPendingHistoryMessages() || restoredRef.current;

			if (!hasPendingHistory) {
				setIsLoadingSession(true);
			}

			try {
				const list = await ohifAssistantService.fetchSessions(clientId);
				setSessions(list);

				// The one automatic start of this study's session, shared with Reporting (which starts
				// one on load too): both used to list, find none and each create one.
				await ohifAssistantService.ensureSession({ resumeLatest: !hasPendingHistory });

				// A session created by that start (here or by Reporting) is not in the list read above:
				// read the list again so the switcher shows it.
				const activeSessionId = ohifAssistantService.getSessionId();
				if (activeSessionId && !list.some(entry => entry.sessionId === activeSessionId)) {
					const fresh = await ohifAssistantService.fetchSessions(clientId);
					if (Array.isArray(fresh)) {
						setSessions(fresh);
					}
				}

				// Reopened from saved bubbles: the session may have gained messages elsewhere (e.g. the
				// standalone report editor) while the chat was closed. When the server has a user turn that is not
				// shown (compared by text, in order), its history replaces the saved bubbles. Lines only
				// this chat shows (e.g. "Updated the report.", which the server does not keep) never
				// trigger that by themselves.
				const restoredSession = ohifAssistantService.getSessionId();
				if (restoredRef.current && restoredSession && ohifAssistantService.fetchSessionMessages) {
					const history = await ohifAssistantService.fetchSessionMessages(restoredSession);
					if (history && ohifAssistantService.getSessionId() === restoredSession
						&& ohifAssistantService.getClientId() === clientId) {
						const serverBubbles = mapHistoryMessages(history);
						if (hasUnshownUserTurn(serverBubbles, messagesRef.current)) {
							// A reply still typing out: stop its typing first (so it cannot write into the
							// replaced bubbles), and keep its full text once.
							const stream = streamingRef.current;
							let next: Message[] = serverBubbles;
							if (stream) {
								stream.finish();
								const fullText = stream.fullText.trim();
								const onServer = serverBubbles.some(m => m.sender === 'bot'
									&& typeof m.content === 'string' && m.content.trim() === fullText);
								if (!onServer) {
									next = [...serverBubbles, { ...stream.message, content: stream.fullText }];
								}
							}
							setMessages(next);
						}
					}
				}

				setActiveSessionId(ohifAssistantService.getSessionId() ?? null);
			} finally {
				setIsLoadingSession(false);
			}
		};

		init();
	}, [ohifAssistantService]);

	// Signed out, or another tenant: the service dropped every saved chat. This panel drops what it
	// shows and the unsent text too, so nothing of the earlier conversation stays on screen or is
	// saved again.
	useEffect(() => {
		const unsubscribe = ohifAssistantService.onChatCleared?.(() => {
			streamingRef.current?.finish();
			setMessages([]);
			if (inputRef.current) {
				inputRef.current.value = "";
			}
			setInputLength(0);
			setIsBotTyping(false);
		});
		return () => unsubscribe?.();
	}, [ohifAssistantService, setMessages]);

	const beginSessionTransition = useCallback(() => {
		setIsLoadingSession(true);
		setMessages([]);
	}, [setMessages]);

	const handleSessionSelect = useCallback(async (entry: SessionEntry) => {
		if (entry.sessionId === activeSessionId) {
			return;
		}

		beginSessionTransition();

		try {
			const reportId = getReportId(entry);
			await ohifAssistantService.selectSession(entry.sessionId, reportId);
		} catch (error) {
			console.error('Failed to switch session:', errorLabel(error));
			setIsLoadingSession(false);
		}
	}, [ohifAssistantService, activeSessionId, beginSessionTransition]);

	const handleNewSession = useCallback(async () => {
		beginSessionTransition();

		try {
			const newEntry = await ohifAssistantService.createAndStartNewSession();
			const clientId = ohifAssistantService.getClientId();
			const list = await ohifAssistantService.fetchSessions(clientId);
			setSessions(list);
			if (newEntry) {
				setActiveSessionId(newEntry.sessionId);
			}
		} catch (error) {
			console.error('Failed to create new session:', errorLabel(error));
			setIsLoadingSession(false);
		}
	}, [ohifAssistantService, beginSessionTransition]);

	useEffect(() => {
		handleUnreadMessages();
	}, [messages.length]);

	// Keep the bubbles with the service, so closing the chat (which unmounts it), Generate and
	// reopening it show the same conversation.
	useEffect(() => {
		ohifAssistantService.saveChatMessages?.(messages);
	}, [messages, activeSessionId, ohifAssistantService]);

	// Unsent text is saved with the service on every keystroke (memory only), so closing the chat
	// keeps it.
	const handleDraftChange = useCallback((value: string) => {
		ohifAssistantService.saveChatDraft?.(value);
	}, [ohifAssistantService]);

	/**
	 * Handles submission of user input via enter key or send button.
	 *
	 * @param event form event or mouse event
	 */
	const handleSubmit = useCallback(async (): Promise<void> => {
		if (selectedAudioFile) {
			await handleAudioUpload();
			setInputLength(0);
			return;
		}

		await handleActionInput(inputRef.current?.value as string);
		setInputLength(0);
	}, [selectedAudioFile, handleAudioUpload, handleActionInput, setInputLength])


	const handleUnreadMessages = useCallback(() => {
		if (messages.length === 0) {
			return;
		}

		const message = messages[messages.length - 1]
		// if message is null or sent by user or is bot typing or bot is embedded, return
		if (!message || message.sender === "user" || isBotTyping || (settings.general?.embedded
			&& isChatBotVisible(chatBodyRef.current as HTMLDivElement))) {
			return;
		}

		if (settings.isOpen && !isScrolling) {
			return;
		}

		setUnreadCount(prev => prev + 1);
	}, [settings, messages, isBotTyping, isScrolling]);

	/**
	 * Retrieves styles for chat window.
	 */
	const getChatWindowStyle = () => {
		if (!isDesktop && !settings.general?.embedded) {
			return {
				...styles.chatWindowStyle,
				borderRadius: "0px",
				left: "0px",
				right: "auto",
				top: "0px",
				bottom: "auto",
				// height: `${viewportHeight}px`,
			}
		} else {
			return styles.chatWindowStyle;
		}
	}


	const sendButtonComponentMap = useMemo(() => ({
		[Button.AUDIO_UPLOAD_BUTTON]: () => createAudioUploadButton(handleAudioFileSelect, textAreaDisabled, handleNonAudioFile),
		[Button.SEND_MESSAGE_BUTTON]: () => createSendButton(handleSubmit),
	}), [handleAudioFileSelect, textAreaDisabled, handleSubmit, handleNonAudioFile]);

	const trailingButtonComponentMap = useMemo(() => ({
		[Button.SEND_MESSAGE_BUTTON]: () => createSendButton(handleSubmit),
	}), [handleSubmit]);

	useEffect(() => {
		setAttachInputButton(sendButtonComponentMap[Button.AUDIO_UPLOAD_BUTTON]());

		const trailingButtonIds = (settings.chatInput?.buttons ?? []).filter(
			(buttonId) => buttonId !== Button.AUDIO_UPLOAD_BUTTON
		);
		const trailingConfig = getButtonConfig(
			{ ...settings, chatInput: { ...settings.chatInput, buttons: trailingButtonIds } },
			trailingButtonComponentMap
		);
		setChatInputButtons(trailingConfig.chatInput);

		const buttonConfig = getButtonConfig(settings, sendButtonComponentMap);
		setHeaderButtons(buttonConfig.header);
	}, [settings, sendButtonComponentMap, trailingButtonComponentMap, handleSubmit]);

	return (
		<div
			onMouseDown={(event: MouseEvent) => {
				// checks if user is interacting with chatbot for the first time
				if (!hasFlowStarted && settings.general?.flowStartTrigger === "ON_CHATBOT_INTERACT") {
					setHasFlowStarted(true);
				}
			}}
			className="rcb-chat-bot rcb-window-embedded"
			style={{ height: "100%", marginTop: '1px' }}
		>

			<div
				style={getChatWindowStyle()}
				className="rcb-chat-window"
			>

				<div className="rcb-chat-header-section">
					<div className="rcb-chat-header-container">
						<div className="rcb-chat-header">
							<div
								style={{ backgroundImage: `url(${settings.header?.avatar})` }}
								className="rcb-bot-avatar"
							/>

							Assistant
						</div>
						<div className="rcb-chat-header">
							{headerButtons?.map((button: JSX.Element, index: number) =>
								<Fragment key={index}>{button}</Fragment>
							)}
							<AssistantHelp />
						</div>
					</div>
					<SessionSwitcher
						sessions={sessions}
						activeSessionId={activeSessionId}
						onSessionSelect={handleSessionSelect}
						onNewSession={handleNewSession}
						disabled={isLoadingSession}
					/>
				</div>
				{chatEmpty && (
					<div className="htrn-aw rcb-welcome-row">
						<AssistantWelcome onPick={onWelcomePick} />
					</div>
				)}
				<ChatBotBody chatBodyRef={chatBodyRef} isBotTyping={isBotTyping}
					isLoadingChatHistory={false} isLoadingSession={isLoadingSession}
					chatScrollHeight={chatScrollHeight}
					setChatScrollHeight={setChatScrollHeight} setIsLoadingChatHistory={() => {}}
					isScrolling={isScrolling} setIsScrolling={setIsScrolling}
					unreadCount={unreadCount} setUnreadCount={setUnreadCount}
				/>
				{settings.general?.showInputRow &&
					<ChatBotInput
						inputRef={inputRef} textAreaDisabled={textAreaDisabled}
						inputLength={inputLength}
						setInputLength={setInputLength} handleSubmit={handleSubmit}
						hasFlowStarted={hasFlowStarted} setHasFlowStarted={setHasFlowStarted}
						attachButton={attachInputButton}
						trailingButtons={chatInputButtons}
						selectedAudioFile={selectedAudioFile}
						onAudioFileRemove={handleAudioFileRemove}
						initialValue={initialDraft}
						onValueChange={handleDraftChange}
					/>
				}

			</div>
		</div>
	);
};

export default ChatBotContainer;