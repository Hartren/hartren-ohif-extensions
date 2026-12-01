/**
 * The one phone breakpoint: a narrow screen, a phone or small tablet on its side, or any
 * landscape screen with little height. The panel layout, the compact toolbar and the phone CSS all
 * follow it. The CSS and the Reporting extension read it as the `rpt-compact` class on <html>
 * (see watchCompactScreen), so the query is written only here.
 */
export const COMPACT_QUERY =
    '(max-width: 767px), (max-width: 991px) and (orientation: landscape), (max-height: 520px) and (orientation: landscape)';

/** The class on <html> while COMPACT_QUERY matches. */
export const COMPACT_CLASS = 'rpt-compact';

export const isMobileOrWideLandscape = (): boolean =>
    typeof window !== 'undefined' && !!window.matchMedia?.(COMPACT_QUERY).matches;

/**
 * Keeps `html.rpt-compact` in step with COMPACT_QUERY (rotation, a resized window). Returns the cleanup.
 */
export const watchCompactScreen = (): (() => void) => {
    if (typeof window === 'undefined' || !window.matchMedia) {
        return () => undefined;
    }
    const query = window.matchMedia(COMPACT_QUERY);
    const sync = () => document.documentElement.classList.toggle(COMPACT_CLASS, !!query.matches);
    sync();
    query.addEventListener?.('change', sync);
    return () => {
        query.removeEventListener?.('change', sync);
        document.documentElement.classList.remove(COMPACT_CLASS);
    };
};

export const getLayoutPanelsConfig = (tracked, dicomSeg, assistant) => {
    const compact = isMobileOrWideLandscape();

    return {
        leftPanels: compact ? [tracked.thumbnailList, dicomSeg.panel, tracked.measurements, assistant.panel] : [tracked.thumbnailList],
        rightPanels: compact ? [] : [dicomSeg.panel, tracked.measurements, assistant.panel],
        // A larger screen opens with the Assistant chat showing in the right panel, on every load
        // (nothing about the panel is remembered). A phone keeps every panel closed: there the chat
        // is a tab of the left drawer, which would cover the image.
        rightPanelClosed: compact,
        // Read by the Assistant ViewerLayout: the right panel's first tab is the chat, not Segmentation.
        rightPanelDefaultPanelId: compact ? undefined : assistant.panel,
        // Every way into the viewer (sample case, study list, a study URL, a hosting page's frame) opens on
        // the image with Reporting beside it: the Studies panel is one click away, not open by default.
        leftPanelClosed: true,
    };
};

/**
 * The toolbar on a phone: four tools plus More, so it fits a 360px screen. Everything else the
 * desktop toolbar has goes to More (see getPhoneMoreTools).
 */
export const PHONE_PRIMARY = ['WindowLevel', 'MeasurementTools', 'Assistant', 'GenerateReport', 'MoreTools'];

/**
 * Left off a phone. A phone shows one viewport, so Layout, Crosshairs and ImageSliceSync have nothing
 * to work on, and TrackballRotate is for 3D only. The rest need a precise pointer or a second
 * viewport, or they are specialist (calibration, ultrasound, segment labels): ImageOverlayViewer,
 * CalibrationLine, AdvancedMagnify, UltrasoundDirectionalTool, WindowLevelRegion and SegmentLabelTool.
 */
export const PHONE_LEFT_OUT = [
    'Layout',
    'TrackballRotate',
    'Crosshairs',
    'ImageSliceSync',
    'ImageOverlayViewer',
    'CalibrationLine',
    'AdvancedMagnify',
    'UltrasoundDirectionalTool',
    'WindowLevelRegion',
    'SegmentLabelTool',
];

/**
 * More on a phone, built from the desktop toolbar: the desktop row's tools that are not on the phone
 * row come first, in their order, then the desktop More list. A tool added to the mode's toolbar
 * therefore lands in More on a phone without a change here.
 */
export const getPhoneMoreTools = (desktopPrimary: string[] = [], desktopMore: string[] = []): string[] => {
    const skip = new Set([...PHONE_PRIMARY, ...PHONE_LEFT_OUT]);
    const more: string[] = [];
    for (const id of [...desktopPrimary, ...desktopMore]) {
        if (!skip.has(id) && !more.includes(id)) {
            more.push(id);
        }
    }
    return more;
};

type ToolbarSections = { primary: string[]; MoreTools: string[] };

const readSections = (toolbarService): ToolbarSections => {
    const sections = toolbarService.state?.buttonSections ?? {};
    return { primary: [...(sections.primary ?? [])], MoreTools: [...(sections.MoreTools ?? [])] };
};

/** The phone row and More list made from a desktop toolbar. */
export const getPhoneSections = (desktop: ToolbarSections): ToolbarSections => ({
    // Only tools the desktop row has; More stays last.
    primary: PHONE_PRIMARY.filter(id => id === 'MoreTools' || desktop.primary.includes(id)),
    MoreTools: getPhoneMoreTools(desktop.primary, desktop.MoreTools),
});

const setSections = (toolbarService, sections: ToolbarSections) => {
    // updateSection only appends to a section, so each one is cleared first.
    for (const section of ['primary', 'MoreTools'] as const) {
        toolbarService.clearButtonSection(section);
        toolbarService.updateSection(section, sections[section]);
    }
};

/**
 * On a phone, replaces the toolbar's primary row and More list. Returns whether it did. `desktop` is
 * the desktop toolbar to build from, the toolbar's current sections by default.
 */
export const applyPhoneToolbar = (toolbarService, desktop?: ToolbarSections): boolean => {
    if (!toolbarService || !isMobileOrWideLandscape()) {
        return false;
    }
    setSections(toolbarService, getPhoneSections(desktop ?? readSections(toolbarService)));
    return true;
};

/**
 * Keeps the toolbar in step with COMPACT_QUERY: the phone toolbar while it matches, the desktop one
 * (as registered when this is called) when it stops matching after a rotation or a resize. Returns
 * the cleanup, which stops listening and leaves the toolbar as it is.
 */
export const watchPhoneToolbar = (toolbarService): (() => void) => {
    if (!toolbarService) {
        return () => undefined;
    }
    const desktop = readSections(toolbarService);
    let phone = applyPhoneToolbar(toolbarService, desktop);
    if (typeof window === 'undefined' || !window.matchMedia) {
        return () => undefined;
    }
    const query = window.matchMedia(COMPACT_QUERY);
    const sync = () => {
        if (query.matches) {
            phone = applyPhoneToolbar(toolbarService, desktop);
        } else if (phone) {
            setSections(toolbarService, desktop);
            phone = false;
        }
    };
    query.addEventListener?.('change', sync);
    return () => query.removeEventListener?.('change', sync);
};
