/**
 * Hartren settings for the OHIF viewer: sample.
 *
 * Every Hartren key has a default, so a viewer needs none of them: with no Hartren keys it connects to
 * https://api.hartren.com/api and shows Sign in with Hartren. The keys below are commented out and
 * show their defaults. Uncomment only what you change.
 *
 * How to use it:
 * 1. Create your Hartren account first: https://www.hartren.com/plans ("Sign up free"),
 *    and accept the Terms of Use when the site asks. Sign in later at https://www.hartren.com/login.
 * 2. Copy the viewer's platform/app/public/config/default.js to platform/app/public/config/hartren.js.
 * 3. Add the keys you change inside its `window.config = { ... }` object, next to OHIF's own settings.
 * 4. Start the viewer with APP_CONFIG=config/hartren.js pnpm start
 *
 * This file holds no secrets and must never hold one: anyone who opens the viewer can read it.
 */
window.config = {
  // ...OHIF's own settings (routerBasename, dataSources, and so on) stay here.

  // Sign in with Hartren.
  // hartren: {
  //   apiUrl: 'https://api.hartren.com/api', // the API Sign in with Hartren signs in against (https, or http://localhost)
  //   clientId: 'hartren-ohif', // which Hartren sign-in client the viewer is
  //   authorizeUrl: 'https://www.hartren.com/oauth/authorize', // the Hartren sign-in page
  // },

  // API the Assistant and Reporting send sessions, chat and reports to. Default: hartren.apiUrl,
  // then 'https://api.hartren.com/api'.
  // hartrenApiUrl: 'https://api.hartren.com/api',

  // reporting: {
  //   measurementSync: true, // the default: keeps Report data's measurements in step with the viewer's tracked measurements (false turns it off; findings then cannot link to measurements)
  //   autoLoadPriors: true, // the default: loads prior reports into Report data's Prior reports on study or order open (HL7 order priors, and FHIR priors for an active SMART on FHIR launch); false turns it off
  //   priorLookbackYears: 3, // how many years back the FHIR prior lookup searches; leave it out for the server default
  //   getSmartPriorsContext: async () => host.getSmartLaunch(), // returns { hubId, patientId, accessToken } for the active SMART launch, or null; set it when the viewer runs in another window, iframe or origin than the SMART launch page
  // },

  // A viewer with its own sign-in passes each user's short-lived
  // Hartren token here. Leave it out: Sign in with Hartren fills it in after you sign in, and
  // setting it turns the sign-in button off.
  // accessToken: () => myBackend.getHartrenUserToken(),

  // Advanced, leave out:
  // ohifBaseUrl: 'https://api.hartren.com/api', // report API only; default hartrenApiUrl
  // hartrenAuthHostOrigins: ['https://portal.example.org'], // only when another page frames the viewer; default []
};
