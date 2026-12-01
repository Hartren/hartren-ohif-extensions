import React from "react";
import { SendButton, AudioUploadButton } from "../ui/ChatButtons";
import { ButtonConfig, Settings } from "./types";
import { Button } from "./constants";

// type guard to check if a value is a button key
const isButton = (value: string): value is (keyof typeof Button) => {
	return Object.values(Button).includes(value);
};

/**
 * Retrieves the button configurations for header, chat input and footer then builds the buttons.
 * @param settings options provided to the bot to determine buttons shown
 * @param buttonComponentMap a mapping between default buttons and their components
 */
export const getButtonConfig = (
	settings: Settings,
	buttonComponentMap: { [x: string]: () => JSX.Element }
): ButtonConfig => {
	const buttonDisabledMap = {
		[Button.AUDIO_UPLOAD_BUTTON]: false,
		[Button.SEND_MESSAGE_BUTTON]: false,
		[Button.VOICE_MESSAGE_BUTTON]: true,
	};

	const buttonCache: { [key: string]: JSX.Element } = {};

	const mapButtons = (buttons: Array<string | JSX.Element> | undefined) => {
		if (!buttons) {
			return [];
		}

		return buttons
			.map(button => {
				// for each default button present, check if it is enabled
				if (typeof button === "string") {
					if (isButton(button) && !buttonDisabledMap[button]) {
						if (buttonCache[button]) {
							return buttonCache[button];
						}
						const buttonCondition = buttonComponentMap[button];
						if (typeof buttonCondition === "function") {
							const createdButton = buttonCondition();
							buttonCache[button] = createdButton;
							return createdButton;
						}
						return null;
					}
					return null;
				}

				// if custom button, nothing to check
				return button;
			})
			.filter((button) => button !== null) as JSX.Element[];
	};

	const headerButtons = mapButtons(settings.header?.buttons);
	const chatInputButtons = mapButtons(settings.chatInput?.buttons);
	const footerButtons = mapButtons(settings.footer?.buttons);

	return { header: headerButtons, chatInput: chatInputButtons, footer: footerButtons };
}

// functions below are self-explanatory (used to create the default button components)

export const createSendButton = (
	handleSubmit: () => Promise<void>
) => {
	return (<SendButton handleSubmit={handleSubmit} />)
}

export const createAudioUploadButton = (
	onFileSelect: (file: File) => void,
	disabled: boolean,
	onRejectFile?: (file: File) => void
) => {
	return (<AudioUploadButton onFileSelect={onFileSelect} onRejectFile={onRejectFile} disabled={disabled} />)
}