/**
 * Defaults for the Hartren keys in the viewer's app config (`window.config`). Every key works
 * without being set: a viewer with no Hartren keys connects to the Hartren API and shows
 * "Sign in with Hartren". Shared by the Assistant and Reporting extensions.
 */
export const DEFAULT_HARTREN_API_URL = 'https://api.hartren.com/api';

/** The Hartren sign-in client a viewer signs in as ("Sign in with Hartren"). */
export const DEFAULT_HARTREN_CLIENT_ID = 'hartren-ohif';
