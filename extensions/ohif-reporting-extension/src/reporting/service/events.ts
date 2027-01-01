/** The events `ReportingDataService` publishes. Kept apart from the service so the UI can name them. */
export const REPORTING_EVENTS = {
  SESSION_CHANGED: 'event::ReportingDataService:sessionChanged',
  INIT_STATE_CHANGED: 'event::ReportingDataService:initStateChanged',
  TEMPLATE_CHANGED: 'event::ReportingDataService:templateChanged',
  /** The template defaults (org default, the user's own, the one-time notice) were loaded or changed. */
  TEMPLATE_DEFAULTS_CHANGED: 'event::ReportingDataService:templateDefaultsChanged',
  CANDIDATES_BULK_REVIEWED: 'event::ReportingDataService:candidatesBulkReviewed',
  /** A prior lesion link decision (linked, notAMatch, unlink, or new) changed. */
  PRIOR_LINK_CHANGED: 'event::ReportingDataService:priorLinkChanged',
  ITEMS_CHANGED: 'event::ReportingDataService:itemsChanged',
  /** Non-blocking notice about automatic prior report loading (e.g. EHR authorization expired or unavailable). */
  PRIOR_NOTICE_CHANGED: 'event::ReportingDataService:priorNoticeChanged',
  KEY_IMAGES_CHANGED: 'event::ReportingDataService:keyImagesChanged',
  NEW_ITEM_FROM_ASSISTANT: 'event::ReportingDataService:newItemFromAssistant',
  REPORT_STALE_CHANGED: 'event::ReportingDataService:reportStaleChanged',
  RENDER_STARTED: 'event::ReportingDataService:renderStarted',
  RENDER_FINISHED: 'event::ReportingDataService:renderFinished',
  RENDER_FAILED: 'event::ReportingDataService:renderFailed',
  RENDER_DISCARDED: 'event::ReportingDataService:renderDiscarded',
  BUSY_CHANGED: 'event::ReportingDataService:busyChanged',
  CITED_ITEMS_CHANGED: 'event::ReportingDataService:citedItemsChanged',
  /** The letter's status, lock, saving or edited state changed. */
  LETTER_CHANGED: 'event::ReportingDataService:letterChanged',
  /** Saving, issuing as preliminary or signing the letter failed. */
  LETTER_FAILED: 'event::ReportingDataService:letterFailed',
  /** The server had a newer letter (saved while the viewer was hidden), and it is now on screen. */
  LETTER_REPLACED: 'event::ReportingDataService:letterReplaced',
  /** The Assistant asked to delete an item and the radiologist's answer is awaited, or it was answered. */
  REMOVAL_QUESTION_CHANGED: 'event::ReportingDataService:removalQuestionChanged',
  /** A Generate succeeded and its draft was saved: tell the Assistant. */
  REPORT_GENERATED: 'event::ReportingDataService:reportGenerated',
  /** An Assistant turn wants a regenerate but the report was edited by hand: show the warning first. */
  GENERATE_CONFIRM_REQUESTED: 'event::ReportingDataService:generateConfirmRequested',
  /** The Assistant's signReport asked for the Sign confirmation popup. It never signs. */
  SIGN_CONFIRM_REQUESTED: 'event::ReportingDataService:signConfirmRequested',
  /** Generate was asked with no clinical findings: ask before generating from template defaults. */
  ZERO_FINDINGS_CONFIRM_REQUESTED: 'event::ReportingDataService:zeroFindingsConfirmRequested',
  /** Report Check advisory items or loading state changed. */
  REPORT_CHECK_CHANGED: 'event::ReportingDataService:reportCheckChanged',
  /** Auto template recommendation list or dismissal state changed. */
  TEMPLATE_RECOMMENDATIONS_CHANGED: 'event::ReportingDataService:templateRecommendationsChanged',
} as const;
