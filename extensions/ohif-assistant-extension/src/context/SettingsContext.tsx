import { useContext, createContext, Dispatch, SetStateAction } from "react";

import { Settings } from "../utils/types";

/**
 * Creates the useSettings() hook to manage settings for the chatbot.
 */
type SettingsContextType = {
	settings: Settings;
	setSettings: Dispatch<SetStateAction<Settings>>;
}
const SettingsContext = createContext<SettingsContextType>({ settings: {}, setSettings: () => null });
const useSettings = () => useContext(SettingsContext);

export {
	SettingsContext,
	useSettings
};