import React from 'react';
import { addIcon } from '@ohif/ui';
import { Icons } from '@ohif/ui-next';
import { id } from './id';
import { AssistantPanel } from './ui';
import { activateAssistantChat, ASSISTANT_PANEL_ID } from './commands/activateAssistant';
import OHIFAssistantService from './services/OHIFAssistantService';
import AssistantStateService from './services/AssistantStateService';
import getToolbarModule from './getToolbarModule';
import getLayoutTemplateModule from './getLayoutTemplateModule.js';
import { ReactComponent as chatbotIcon } from './assets/icons/chatbot.svg';
import AssistantToolbarIcon, { ASSISTANT_TOOLBAR_ICON } from './ui/Assistant/AssistantToolbarIcon';
import { assistantPlugin } from './assistantPlugins/assistantPlugin';
import { ReactComponent as speaker } from './assets/speakers.svg';
import { ReactComponent as speakerMuted } from './assets/speaker-muted.svg';
import * as assistantUI from './ui';
import './mobile.css';
import './theme/reportingTheme.css';
import './theme/assistantTheme.css';
import { errorLabel } from './utils/errorLabel';
import { installPopupSignIn } from './utils/popupSignIn';
/**
 * Only the modules this extension provides are declared. OHIF skips a module function that is
 * missing, but logs a warning for one that returns nothing, so no empty stubs are kept here.
 */
export default {
  /**
   * Only required property. Should be a unique value across all extensions.
   * You ID can be anything you want, but it should be unique.
   */
  id,

  /**
   * Perform any pre-registration tasks here. This is called before the extension
   * is registered. Usually we run tasks such as: configuring the libraries
   * (e.g. cornerstone, cornerstoneTools, ...) or registering any services that
   * this extension is providing.
   */
  preRegistration: ({ servicesManager, commandsManager, configuration = {} }) => {
    // "Sign in with Hartren" (config.hartren) when the viewer has no token: before the service starts,
    // so it finds the token getter.
    try {
      installPopupSignIn();
    } catch (error) {
      console.error('[@hartren/ohif-assistant-extension] popup sign-in setup failed:', errorLabel(error));
    }
    servicesManager.registerService(AssistantStateService.REGISTRATION);

    try {
      servicesManager.registerService(OHIFAssistantService.REGISTRATION);
    } catch (error) {
      console.error('[@hartren/ohif-assistant-extension] OHIFAssistantService registration failed:', errorLabel(error));
    }

    // The svg has a hardcoded 800px size; give it the toolbar icon size (28px) unless overridden.
    Icons.addIcon('chatbot', props => React.createElement(chatbotIcon, { width: 28, height: 28, ...props }));
    // The toolbar's Assistant button shows the Assistant logo.
    Icons.addIcon(ASSISTANT_TOOLBAR_ICON, props => React.createElement(AssistantToolbarIcon, props));
    addIcon('speaker', speaker);
    addIcon('speakerMuted', speakerMuted);
  },
  /**
   * PanelModule should provide a list of panels that will be available in OHIF
   * for Modes to consume and render. Each panel is defined by a {name,
   * iconName, iconLabel, label, component} object. Example of a panel module
   * is the StudyBrowserPanel that is provided by the default extension in OHIF.
   */
  getPanelModule: ({ servicesManager, commandsManager, extensionManager }) => {
    return [
      {
        name: 'assistantPanel',
        iconName: 'chatbot',
        label: 'Assistant',
        iconLabel: 'Assistant',
        component: () => {
          return <AssistantPanel
            servicesManager={servicesManager}
          />;
        },
      },
    ];

  },
  /**
   * ToolbarModule should provide a list of tool buttons that will be available in OHIF
   * for Modes to consume and use in the toolbar. Each tool button is defined by
   * {name, defaultComponent, clickHandler }. Examples include radioGroupIcons and
   * splitButton toolButton that the default extension is providing.
   */
  getToolbarModule,
  /**
   * LayoutTemplateModule should provide a list of layout templates that will be
   * available in OHIF for Modes to consume and use to layout the viewer.
   * Each layout template is defined by a { name, id, component}.
   */
  getLayoutTemplateModule,
  /**
   * CommandsModule should provide a list of commands that will be available in OHIF
   * for Modes to consume and use in the viewports. Each command is defined by
   * an object of { actions, definitions, defaultContext } where actions is an
   * object of functions, definitions is an object of available commands, their
   * options, and defaultContext is the default context for the command to run against.
   */
  getCommandsModule: ({ servicesManager, commandsManager, extensionManager }) => {
    const { panelService } = servicesManager.services;

    return {
      definitions: {
        ...assistantPlugin(servicesManager),
        activateAssistant: {
          commandFn: ({ }) => {
            const { assistantStateService } = servicesManager.services;
            activateAssistantChat({
              assistantStateService,
              panelService,
              panelId: ASSISTANT_PANEL_ID,
            });
          }
        },
      }
    }
  },

  onModeEnter({ servicesManager }) {
    const { ohifAssistantService } = servicesManager.services;
    if (!ohifAssistantService?.getAgent()) {
      return;
    }
    // Assistant is on by default. This sets the flag instead of flipping it: the service outlives the
    // mode (re-entering a mode would turn it off) and onModeEnter can run more than once per entry.
    if (!ohifAssistantService.isAssistantEnabled()) {
      ohifAssistantService.setAssistantEnabled(true);
    }
  },
  onModeExit({ servicesManager }) {
    const { ohifAssistantService } = servicesManager.services;
    if (ohifAssistantService) {
      ohifAssistantService.destroy?.();
    }
  },
};

export { assistantUI };