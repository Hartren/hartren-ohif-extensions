/**
 * The viewer adapter contract and launch context types of the Hartren Reporting SDK, as the OHIF
 * adapter uses them. This mirrors the SDK's published declarations (adapter and launch context)
 * until the extension depends on the SDK package; the adapter tests run the SDK's own conformance
 * kit (tests/sdkConformance), so a drift between the two fails there.
 */

export type Unsubscribe = () => void;

export interface AdapterCapabilities {
  readonly measurements: boolean;
  readonly focusMeasurement: boolean;
  readonly captureImage: boolean;
  readonly keyImages: boolean;
  readonly launchContext: boolean;
  /** showImage is implemented (optional key: an adapter without it does not show images on request). */
  readonly showImage?: boolean;
}

/** The study on screen, identifiers only: never a patient name, MRN or birth date. */
export interface StudyContext {
  readonly studyInstanceUid: string;
  readonly accessionNumber?: string;
  readonly modality?: string;
  readonly description?: string;
  readonly bodyPart?: string;
}

export interface AccessionOnlyStudy {
  readonly accessionNumber: string;
  readonly studyInstanceUid?: never;
}

export interface LaunchContext {
  readonly study: StudyContext | AccessionOnlyStudy;
  readonly templateId?: string;
  readonly reportId?: string;
}

export interface ImageRef {
  readonly studyInstanceUid: string;
  readonly seriesInstanceUid: string;
  readonly sopInstanceUid: string;
  readonly frame?: number;
}

export interface ViewerMeasurement {
  readonly id: string;
  readonly image: ImageRef;
  readonly kind: string;
  readonly label?: string;
  readonly value?: number;
  readonly unit?: string;
}

export interface CaptureOptions {
  readonly format?: 'image/png' | 'image/jpeg';
  readonly maxSize?: number;
}

export interface ViewerAdapter {
  readonly id: string;
  readonly capabilities: AdapterCapabilities;
  getStudyContext(): Promise<StudyContext | null>;
  subscribeStudy(onChange: (study: StudyContext | null) => void): Unsubscribe;
  getCurrentImage(): Promise<ImageRef | null>;
  subscribeCurrentImage(onChange: (image: ImageRef | null) => void): Unsubscribe;
  listMeasurements(): Promise<readonly ViewerMeasurement[]>;
  subscribeMeasurements(onChange: (measurements: readonly ViewerMeasurement[]) => void): Unsubscribe;
  focusMeasurement?(measurementId: string): void;
  captureImage?(options?: CaptureOptions): Promise<Blob>;
  getLaunchContext?(): LaunchContext | null;
  /** Shows an image (study, series, instance, frame). An image the viewer does not have is ignored, never thrown. */
  showImage?(image: Partial<ImageRef>): void;
}
