import React, { useState, useRef, useEffect } from 'react';
import './AssistantPanel.css';
import ChatBot from '../ChatBot';
import PopupSignInCard from '../PopupSignIn/PopupSignInCard';
import { usePopupSignIn } from '../PopupSignIn/usePopupSignIn';
const AssistantPanel = ({
    servicesManager,
}) => {
    useEffect(() => {
        const { assistantStateService } = servicesManager.services;
        assistantStateService?.setChatPanelVisible?.(true);
        return () => assistantStateService?.setChatPanelVisible?.(false);
    }, [servicesManager]);
    // Viewer with `config.hartren` and no other token: sign in before the chat is shown.
    const popupAuth = usePopupSignIn();

    if (popupAuth.enabled && popupAuth.status === 'signed-out') {
        return (
            <div className='assistant-chatbot'>
                <PopupSignInCard auth={popupAuth} />
            </div>
        );
    }

    return (
        <div className='assistant-chatbot'>
            <ChatBot
                settings={{
                    audio: { disabled: false },
                    chatInput: { botDelay: 1000 },
                    userBubble: { showAvatar: true },
                    botBubble: { showAvatar: true },
                    voice: { disabled: false },
                }}
                servicesManager={servicesManager}
            ></ChatBot>
        </div>
    )
};

export default AssistantPanel;


