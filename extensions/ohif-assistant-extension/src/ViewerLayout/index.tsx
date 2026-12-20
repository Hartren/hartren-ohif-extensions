/**
 * Viewer layout for the Assistant extension.
 *
 * Adapted from OHIF (https://github.com/OHIF/Viewers), MIT License, Copyright (c) 2018 Open Health
 * Imaging Foundation. See THIRD_PARTY_NOTICES.md.
 *
 * This is a copy of the OHIF 3.13.0 default layout (extensions/default/src/ViewerLayout/index.tsx,
 * upstream commit 7aec1113d) with five additions, marked below:
 *   1. the Reporting column beside the viewport grid (rail / docked / expanded),
 *   2. the expanded mode (side panels collapse, the study becomes a live hold on the left),
 *   3. the floating assistant widget, anchored to the same stage as the Reporting column,
 *   4. phones: the layout fills the dynamic viewport and side panels float over the viewer,
 *   5. `rightPanelDefaultPanelId`: the right panel opens on that tab (the Assistant chat) instead of the first.
 *
 * OHIF 3.13 cannot do (1) and (2) from outside: the side panel resize API is private to the layout.
 * Keep the diff against upstream small and re-sync it when OHIF is upgraded.
 */
import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';

import { InvestigationalUseDialog } from '@ohif/ui-next';
import { HangingProtocolService } from '@ohif/core';
import { useAppConfig } from '@state';
import ViewerHeader from '@ohif/extension-default/src/ViewerLayout/ViewerHeader';
import SidePanelWithServices from '@ohif/extension-default/src/Components/SidePanelWithServices';
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from '@ohif/ui-next';
import useResizablePanels from '@ohif/extension-default/src/ViewerLayout/ResizablePanelsHook';

// Hartren
import Assistant from '../ui/Assistant';
import { sideForAssistantPanel, initialTabIndex } from '../commands/activateAssistant';
import { useReportingState } from './useReportingState';
import { investigationalUseDialogConfiguration } from '../utils/playgroundBridge';
import './ViewerLayout.css';

const resizableHandleClassName = 'mt-[1px] bg-background';

// Component providers registered by the structured report extension.
const REPORTING_COLUMN = '@hartren/ohif-reporting-extension.panelModule.reporting';
const REPORTING_POINTER = '@hartren/ohif-reporting-extension.panelModule.reportingPointer';

function ViewerLayout({
  // From Extension Module Params
  extensionManager,
  servicesManager,
  hotkeysManager,
  commandsManager,
  // From Modes
  viewports,
  ViewportGridComp,
  leftPanelClosed = false,
  rightPanelClosed = false,
  leftPanelResizable = false,
  rightPanelResizable = false,
  leftPanelInitialExpandedWidth,
  rightPanelInitialExpandedWidth,
  leftPanelMinimumExpandedWidth,
  rightPanelMinimumExpandedWidth,
  // The right panel tab showing on load (by panel id); the first tab when unset or not found.
  rightPanelDefaultPanelId,
}: withAppTypes): React.FunctionComponent {
  const [appConfig] = useAppConfig();

  const { panelService, hangingProtocolService, customizationService, reportingStateService, assistantStateService } =
    servicesManager.services;
  const [showLoadingIndicator, setShowLoadingIndicator] = useState(appConfig.showLoadingIndicator);

  const hasPanels = useCallback(
    (side): boolean => !!panelService.getPanels(side).length,
    [panelService]
  );

  const [hasRightPanels, setHasRightPanels] = useState(hasPanels('right'));
  const [hasLeftPanels, setHasLeftPanels] = useState(hasPanels('left'));
  const [leftPanelClosedState, setLeftPanelClosed] = useState(leftPanelClosed);
  const [rightPanelClosedState, setRightPanelClosed] = useState(rightPanelClosed);
  // Worked out once, from the right panel tabs registered when the layout first renders.
  const [rightPanelActiveTabIndex] = useState(() =>
    initialTabIndex(panelService.getPanels('right'), rightPanelDefaultPanelId)
  );

  const [
    leftPanelProps,
    rightPanelProps,
    resizablePanelGroupProps,
    resizableLeftPanelProps,
    resizableViewportGridPanelProps,
    resizableRightPanelProps,
    onHandleDragging,
  ] = useResizablePanels(
    leftPanelClosed,
    setLeftPanelClosed,
    rightPanelClosed,
    setRightPanelClosed,
    hasLeftPanels,
    hasRightPanels,
    leftPanelInitialExpandedWidth,
    rightPanelInitialExpandedWidth,
    leftPanelMinimumExpandedWidth,
    rightPanelMinimumExpandedWidth
  );

  const handleMouseEnter = () => {
    (document.activeElement as HTMLElement)?.blur();
  };

  const LoadingIndicatorProgress = customizationService.getCustomization(
    'ui.loadingIndicatorProgress'
  );

  // Reporting
  const reporting = useReportingState(reportingStateService);
  const isExpanded = reporting?.mode === 'expanded';

  const getOptionalComponent = useCallback(
    id => {
      try {
        return extensionManager.getModuleEntry(id)?.component ?? null;
      } catch {
        return null;
      }
    },
    [extensionManager]
  );
  const ReportingColumn = useMemo(
    () => getOptionalComponent(REPORTING_COLUMN),
    [getOptionalComponent]
  );
  const ReportingPointer = useMemo(
    () => getOptionalComponent(REPORTING_POINTER),
    [getOptionalComponent]
  );

  // The latest side panel handlers, so the state subscription below never holds stale ones.
  const sidePanels = useRef({ leftPanelProps, rightPanelProps });
  sidePanels.current = { leftPanelProps, rightPanelProps };
  const sidePanelsClosed = useRef({ left: leftPanelClosedState, right: rightPanelClosedState });
  sidePanelsClosed.current = { left: leftPanelClosedState, right: rightPanelClosedState };

  // Expanded gives the report the whole viewer: collapse both side panels, restore them on Dock.
  useEffect(() => {
    if (!reportingStateService) {
      return;
    }

    let previousMode = reportingStateService.getState().mode;
    let reopen = { left: false, right: false };

    const { unsubscribe } = reportingStateService.subscribe(
      reportingStateService.EVENTS.STATE_CHANGED,
      ({ mode }) => {
        if (mode === previousMode) {
          return;
        }

        if (mode === 'expanded') {
          reopen = {
            left: !sidePanelsClosed.current.left,
            right: !sidePanelsClosed.current.right,
          };
          if (reopen.left) {
            sidePanels.current.leftPanelProps.onClose();
          }
          if (reopen.right) {
            sidePanels.current.rightPanelProps.onClose();
          }
        } else if (previousMode === 'expanded') {
          if (reopen.left) {
            sidePanels.current.leftPanelProps.onOpen();
          }
          if (reopen.right) {
            sidePanels.current.rightPanelProps.onOpen();
          }
          reopen = { left: false, right: false };
        }

        previousMode = mode;
      }
    );

    return unsubscribe;
  }, [reportingStateService]);

  // Assistant icon: open or close the right-side chat panel (visibility comes from AssistantPanel mount).
  useEffect(() => {
    if (!assistantStateService) return undefined;
    const { unsubscribe } = assistantStateService.subscribe(
      assistantStateService.EVENTS.CHAT_PANEL_REQUEST,
      ({ open }) => {
        // Mobile / wide-landscape puts the chat tab in leftPanels (rightPanels is
        // empty). Close or open the side that actually holds the tab.
        const side = sideForAssistantPanel(panelService);
        const props = side === 'left'
          ? sidePanels.current.leftPanelProps
          : sidePanels.current.rightPanelProps;
        if (open) {
          props.onOpen?.();
        } else {
          props.onClose?.();
        }
      }
    );
    return unsubscribe;
  }, [assistantStateService]);

  // Escape returns to side by side, unless it is meant for an open menu or dialog.
  // Capture phase: other handlers in the viewer stop the event before it bubbles up to window.
  useEffect(() => {
    if (!isExpanded) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      const overlayOpen = document.querySelector(
        '[role="dialog"][data-state="open"], [role="alertdialog"], [role="menu"][data-state="open"], [role="listbox"], [aria-modal="true"]'
      );
      if (overlayOpen) {
        return;
      }
      reportingStateService.dock();
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isExpanded, reportingStateService]);

  /**
   * Set body classes (tailwindcss) that don't allow vertical
   * or horizontal overflow (no scrolling). Also guarantee window
   * is sized to our viewport.
   */
  useEffect(() => {
    document.body.classList.add('bg-background');
    document.body.classList.add('overflow-hidden');
    // The page itself never scrolls or bounces, like an app.
    document.documentElement.classList.add('rpt-app');

    return () => {
      document.body.classList.remove('bg-background');
      document.body.classList.remove('overflow-hidden');
      document.documentElement.classList.remove('rpt-app');
    };
  }, []);

  const getComponent = id => {
    const entry = extensionManager.getModuleEntry(id);

    if (!entry || !entry.component) {
      throw new Error(
        `${id} is not valid for an extension module or no component found from extension ${id}. Please verify your configuration or ensure that the extension is properly registered. It's also possible that your mode is utilizing a module from an extension that hasn't been included in its dependencies (add the extension to the "extensionDependencies" array in your mode's index.js file). Check the reference string to the extension in your Mode configuration`
      );
    }

    return { entry };
  };

  useEffect(() => {
    const { unsubscribe } = hangingProtocolService.subscribe(
      HangingProtocolService.EVENTS.PROTOCOL_CHANGED,

      // Todo: right now to set the loading indicator to false, we need to wait for the
      // hangingProtocolService to finish applying the viewport matching to each viewport,
      // however, this might not be the only approach to set the loading indicator to false. we need to explore this further.
      () => {
        setShowLoadingIndicator(false);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [hangingProtocolService]);

  const getViewportComponentData = viewportComponent => {
    const { entry } = getComponent(viewportComponent.namespace);

    return {
      component: entry.component,
      isReferenceViewable: entry.isReferenceViewable,
      displaySetsToDisplay: viewportComponent.displaySetsToDisplay,
    };
  };

  useEffect(() => {
    const { unsubscribe } = panelService.subscribe(
      panelService.EVENTS.PANELS_CHANGED,
      ({ options }) => {
        setHasLeftPanels(hasPanels('left'));
        setHasRightPanels(hasPanels('right'));
        if (options?.leftPanelClosed !== undefined) {
          setLeftPanelClosed(options.leftPanelClosed);
        }
        if (options?.rightPanelClosed !== undefined) {
          setRightPanelClosed(options.rightPanelClosed);
        }
      }
    );

    return () => {
      unsubscribe();
    };
  }, [panelService, hasPanels]);

  const viewportComponents = viewports.map(getViewportComponentData);

  return (
    <div>
      <ViewerHeader
        hotkeysManager={hotkeysManager}
        extensionManager={extensionManager}
        servicesManager={servicesManager}
        appConfig={appConfig}
      />
      {/* Height from the dynamic viewport (dvh), so phone browser bars never cut it off.
          data-*-open: on phones the side panels float over the viewer (ViewerLayout.css). */}
      <div
        className="rpt-layout relative flex w-full flex-row flex-nowrap items-stretch overflow-hidden bg-background"
        data-left-open={hasLeftPanels ? String(!leftPanelClosedState) : undefined}
        data-right-open={hasRightPanels ? String(!rightPanelClosedState) : undefined}
      >
        <React.Fragment>
          {showLoadingIndicator && (
            <LoadingIndicatorProgress className="h-full w-full bg-background" />
          )}
          <ResizablePanelGroup {...resizablePanelGroupProps}>
            {/* LEFT SIDEPANELS */}
            {hasLeftPanels ? (
              <>
                <ResizablePanel {...resizableLeftPanelProps}>
                  <SidePanelWithServices
                    side="left"
                    isExpanded={!leftPanelClosedState}
                    servicesManager={servicesManager}
                    {...leftPanelProps}
                  />
                </ResizablePanel>
                <ResizableHandle
                  onDragging={onHandleDragging}
                  disabled={!leftPanelResizable}
                  className={resizableHandleClassName}
                />
              </>
            ) : null}
            {/* TOOLBAR + GRID (+ Reporting column, widget) */}
            <ResizablePanel {...resizableViewportGridPanelProps}>
              <div
                className="rpt-stage flex h-full flex-1 flex-row"
                data-rpt-mode={reporting?.available ? reporting.mode : undefined}
              >
                <div className="rpt-grid flex h-full flex-1 flex-col">
                  <div
                    className="relative flex h-full flex-1 items-center justify-center overflow-hidden bg-background"
                    onMouseEnter={handleMouseEnter}
                  >
                    <ViewportGridComp
                      servicesManager={servicesManager}
                      viewportComponents={viewportComponents}
                      commandsManager={commandsManager}
                    />
                    {isExpanded && (
                      <button
                        type="button"
                        className="rpt-hold"
                        aria-label="Return to side by side"
                        onClick={() => reportingStateService.dock()}
                      >
                        <span className="rpt-hold-label">Study</span>
                      </button>
                    )}
                  </div>
                </div>
                {ReportingColumn && reporting?.available && (
                  <ReportingColumn
                    servicesManager={servicesManager}
                    commandsManager={commandsManager}
                  />
                )}
                {ReportingPointer && reporting?.available && (
                  <ReportingPointer servicesManager={servicesManager} />
                )}
                <Assistant servicesManager={servicesManager} commandsManager={commandsManager} />
              </div>
            </ResizablePanel>
            {hasRightPanels ? (
              <>
                <ResizableHandle
                  onDragging={onHandleDragging}
                  disabled={!rightPanelResizable}
                  className={resizableHandleClassName}
                />
                <ResizablePanel {...resizableRightPanelProps}>
                  <SidePanelWithServices
                    side="right"
                    isExpanded={!rightPanelClosedState}
                    servicesManager={servicesManager}
                    activeTabIndex={rightPanelActiveTabIndex}
                    {...rightPanelProps}
                  />
                </ResizablePanel>
              </>
            ) : null}
          </ResizablePanelGroup>
        </React.Fragment>
      </div>
      {/* No launch tour: the viewer opens straight to the study. */}
      {/* The Playground frames the viewer with playground=1: no investigational-use dialog there. */}
      <InvestigationalUseDialog
        dialogConfiguration={investigationalUseDialogConfiguration(appConfig?.investigationalUseDialog)}
      />
    </div>
  );
}

export default ViewerLayout;
