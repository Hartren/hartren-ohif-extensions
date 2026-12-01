
import { Styles, Settings } from "./types";
import actionDisabledIcon from "../assets/action_disabled_icon.svg";
import botAvatar from "../assets/bot_avatar.svg";
import userAvatar from "../assets/user_avatar.svg";
import chatIcon from "../assets/chat_icon.svg";
import sendButtonIcon from "../assets/send_icon.svg";
import closeChatIcon from "../assets/close_chat_icon.svg";
import voiceIcon from "../assets/voice_icon.svg";
import audioIcon from "../assets/audio_icon.svg";
export const Button = {
    AUDIO_BUTTON: "audio-button",
    AUDIO_UPLOAD_BUTTON: "audio-upload-button",
    SEND_MESSAGE_BUTTON: "send-button",
    VOICE_MESSAGE_BUTTON: "voice-button",
    CLOSE_CHAT_BUTTON: "close-chat-button",
};

export const DefaultStyles: Styles = {
    // styles
    tooltipStyle: {},
    chatButtonStyle: {},
    notificationBadgeStyle: {},
    chatWindowStyle: {},
    headerStyle: {},
    bodyStyle: {},
    chatInputContainerStyle: {},
    chatInputAreaStyle: {},
    chatInputAreaFocusedStyle: {},
    chatInputAreaDisabledStyle: {},
    userBubbleStyle: {},
    botBubbleStyle: {},
    botOptionStyle: {},
    botOptionHoveredStyle: {},
    botCheckboxRowStyle: {},
    botCheckboxNextStyle: {},
    botCheckMarkStyle: {},
    botCheckMarkSelectedStyle: {},
    sendButtonStyle: {},
    sendButtonHoveredStyle: {},
    characterLimitStyle: {},
    characterLimitReachedStyle: {},
    chatHistoryButtonStyle: {},
    chatHistoryButtonHoveredStyle: {},
    chatHistoryLineBreakStyle: {},
    chatMessagePromptStyle: {},
    chatMessagePromptHoveredStyle: {},
    footerStyle: {},
    loadingSpinnerStyle: {},
    mediaDisplayContainerStyle: {},
};

export const DefaultSettings: Settings = {
    // tracks state of chat window, also the default state to load it in
    isOpen: true,

    // configurations
    general: {
        primaryColor: "var(--rpt-gold)",
        secondaryColor: "var(--rpt-bubble)",
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', 'Oxygen', " +
            "'Ubuntu', 'Cantarell', 'Fira Sans', 'Droid Sans', 'Helvetica Neue', " +
            "sans-serif",
        showHeader: true,
        showFooter: true,
        showInputRow: true,
        actionDisabledIcon: actionDisabledIcon,
        embedded: false,
        desktopEnabled: true,
        mobileEnabled: true,
        flowStartTrigger: "ON_LOAD",
        greetingMessage: "Your radiology assistant is activated",
        speekGreetingMessage: true,
    },
    tooltip: {
        mode: "CLOSE",
        text: "Talk to me! 😊",
    },
    chatButton: {
        icon: chatIcon,
    },
    header: {
        title: '',
        showAvatar: true,
        avatar: botAvatar,
        buttons: [Button.AUDIO_BUTTON],
    },

    audio: {
        disabled: false,
        defaultToggledOn: false,
        language: "en-US",
        voiceNames: ["Microsoft David - English (United States)", "Alex (English - United States)"],
        rate: 1,
        volume: 1,
        icon: audioIcon,
    },
    chatHistory: {
        disabled: true,
        maxEntries: 30,
        storageKey: "rcb-history",
        viewChatHistoryButtonText: "Load Chat History ⟳",
        chatHistoryLineBreakText: "----- Previous Chat History -----",
        autoLoad: false,
    },
    chatInput: {
        disabled: false,
        allowNewline: true,
        enabledPlaceholderText: "Say a finding, or give an instruction",
        disabledPlaceholderText: "",
        showCharacterCount: false,
        characterLimit: -1,
        botDelay: 1000,
        sendButtonIcon: sendButtonIcon,
        blockSpam: true,
        sendOptionOutput: true,
        sendCheckboxOutput: true,
        buttons: [Button.AUDIO_UPLOAD_BUTTON, Button.VOICE_MESSAGE_BUTTON, Button.SEND_MESSAGE_BUTTON]
    },
    chatWindow: {
        showScrollbar: false,
        autoJumpToBottom: false,
        showMessagePrompt: true,
        messagePromptText: "New Messages ↓",
        messagePromptOffset: 30,
    },
    sensitiveInput: {
        maskInTextArea: true,
        maskInUserBubble: true,
        asterisksCount: 10,
        hideInUserBubble: false,
    },
    userBubble: {
        animate: false,
        showAvatar: false,
        avatar: userAvatar,
        simStream: true,
        streamSpeed: 0,
        dangerouslySetInnerHtml: false,
    },
    botBubble: {
        animate: true,
        showAvatar: false,
        avatar: botAvatar,
        simStream: true,
        streamSpeed: 30,
        dangerouslySetInnerHtml: false,
    },
    voice: {
        disabled: false,
        defaultToggledOn: false,
        language: "en-US",
        timeoutPeriod: 10000,
        autoSendDisabled: false,
        autoSendPeriod: 1000,
        sendAsAudio: false,
        icon: voiceIcon,
    },
    footer: {

    },

    advance: {
        useAdvancedMessages: false,
        useAdvancedSettings: false,
        useAdvancedPaths: false,
        useAdvancedStyles: false,
    }
};
export const assistantVoiceState = {
    LISTEN: 'listen',
    SPEAK: 'speak',
    PAUSE: 'pause',
    MUTED:'mute',
    UNMUTED:'unmuted',
    RECORDING:"recording",
    RECORDING_STOPPED:"stopped",
    NO_RESULT: 'NO_RESULT', 
};