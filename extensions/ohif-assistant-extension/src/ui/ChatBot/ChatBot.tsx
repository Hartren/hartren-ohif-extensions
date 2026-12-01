// Adapted from React ChatBotify v1 (https://github.com/tjtanjin/react-chatbotify), MIT License,
// Copyright (c) 2023 Tan Jin. See THIRD_PARTY_NOTICES.md.
import React, { useEffect, useState } from "react";

import ChatBotContainer from "./ChatBotContainer";
import { parseConfig } from "../../utils/configParser";
import { isDesktop } from "../../utils/displayChecker";
import { Styles, Settings, Message } from "../../utils/types";

import { MessagesContext, StylesContext, SettingsContext } from '../../context';

/**
 * Initializes providers for chatbot.
 *
 * @param settings settings to setup the bot
 * @param styles styles to setup the bot
 * @param themes themes to apply to the bot
 */
const ChatBot = ({
	settings,
	styles,
	servicesManager
}: {
	settings?: Settings
	styles?: Styles,
	servicesManager: any
}) => {

	// handles loading of chatbot only when options is loaded
	const [configLoaded, setConfigLoaded] = useState<boolean>(false);

	// handles setting of settings for the chat bot
	const [botSettings, setBotSettings] = useState<Settings>({});

	// handles setting of styles for the chat bot
	const [botStyles, setBotStyles] = useState<Styles>({});

	// handles messages between user and the chat bot. Closing the chat unmounts this component, so
	// reopening it starts from the transcript the service kept for this study and session.
	const [messages, setMessages] = useState<Message[]>(
		() => (servicesManager?.services?.ohifAssistantService?.getChatTranscript?.()?.messages as Message[]) ?? []
	);

	// load options on start
	useEffect(() => {
		loadConfig();
	}, []);

	/**
	 * Loads settings for the chatbot.
	 */
	const loadConfig = async () => {
		const combinedConfig = await parseConfig(settings, styles);

		// is chatbot is currently open, we want to respect its state
		if ("isOpen" in botSettings) {
			combinedConfig.settings.isOpen = botSettings.isOpen;
		}

		setBotSettings(combinedConfig.settings);
		setBotStyles(combinedConfig.styles);
		setConfigLoaded(true);
	}

	/**
	 * Wraps settings provider around child element.
	 * 
	 * @param children child element to wrap around
	 */
	const wrapSettingsProvider = (children: JSX.Element) => {
		return (
			<SettingsContext.Provider value={{ settings: botSettings, setSettings: setBotSettings }}>
				{children}
			</SettingsContext.Provider>
		);
	};

	/**
	 * Wraps styles provider around child element.
	 * 
	 * @param children child element to wrap around
	 */
	const wrapStylesProvider = (children: JSX.Element) => {
		return (
			<StylesContext.Provider value={{ styles: botStyles, setStyles: setBotStyles }}>
				{children}
			</StylesContext.Provider>
		);
	};

	/**
	 * Wraps messages provider around child element.
	 * 
	 * @param children child element to wrap around
	 */
	const wrapMessagesProvider = (children: JSX.Element) => {
		return (
			<MessagesContext.Provider value={{ messages, setMessages }}>
				{children}
			</MessagesContext.Provider>
		);
	};

	/**
	 * Renders chatbot with providers based on given options.
	 */
	const renderChatBot = () => {
		let result = <ChatBotContainer servicesManager={servicesManager} />;
		if (!botSettings.advance?.useAdvancedMessages) {
			result = wrapMessagesProvider(result);
		}

		if (!botSettings.advance?.useAdvancedSettings) {
			result = wrapSettingsProvider(result);
		}

		if (!botSettings.advance?.useAdvancedStyles) {
			result = wrapStylesProvider(result);
		}

		return result;
	}



	return (
		<>
			{renderChatBot()}

		</>
	);
};

export default ChatBot;