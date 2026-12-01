/** Assistant uses this when the address and viewport do not name a study. Not a real StudyInstanceUID. */
export const UNKNOWN_STUDY_UID = 'unknown-study-instance-uid';

export function isKnownStudy(value: unknown): value is string {
  const text = typeof value === 'string' ? value.trim() : '';
  return text !== '' && text !== UNKNOWN_STUDY_UID;
}
