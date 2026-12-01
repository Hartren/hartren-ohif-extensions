import React from "react";
import { useSettings, useStyles } from "../../context";

import "./ChatHistoryLineBreak.css";

/**
 * Indicates the start of old messages when viewing history.
 */
const ChatHistoryLineBreak = () => {

	// handles settings for bot
	const { settings } = useSettings();

	// handles styles for bot
	const { styles } = useStyles();

	return (
		<div className="rcb-line-break-container">
			<div style={styles.chatHistoryLineBreakStyle} className="rcb-line-break-text">
				{settings.chatHistory?.chatHistoryLineBreakText}
			</div>
		</div>
	);
};

export default ChatHistoryLineBreak;