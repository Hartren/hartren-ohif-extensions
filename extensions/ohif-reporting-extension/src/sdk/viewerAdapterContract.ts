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
  /** showOverlay and clearOverlay are implemented. */
  readonly showOverlay?: boolean;
  /** registerRefinementHook is implemented. */
  readonly refinement?: boolean;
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

export interface CodedConcept {
  readonly value: string;
  readonly scheme?: string;
  readonly meaning?: string;
}

export interface ExternalAiMeasurement {
  readonly name: string;
  readonly value: number;
  readonly unit: string;
  readonly code?: CodedConcept;
}

export interface SegRef {
  readonly kind: 'seg';
  readonly seriesInstanceUid: string;
  readonly sopInstanceUid?: string;
  readonly segmentNumber?: number;
  readonly trackingId?: string;
  readonly trackingUniqueIdentifier?: string;
}

export interface BoundingBox {
  readonly kind: 'box';
  readonly seriesInstanceUid: string;
  readonly sopInstanceUid: string;
  readonly frameNumber?: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SliceRange {
  readonly kind: 'slice-range';
  readonly seriesInstanceUid: string;
  readonly startInstanceNumber: number;
  readonly endInstanceNumber: number;
}

export type ExternalAiGeometry = SegRef | BoundingBox | SliceRange;

/** Interactive prompt for a commercial-safe refinement provider (e.g. MedSAM2-compatible click or box prompt). */
export type RefinementPrompt =
  | {
      readonly kind: 'point';
      readonly x: number;
      readonly y: number;
      readonly label?: 'positive' | 'negative';
      readonly frameNumber?: number;
    }
  | {
      readonly kind: 'box';
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly frameNumber?: number;
    };

export interface RefinementRequest {
  readonly candidateId: string;
  readonly geometry: ExternalAiGeometry;
  readonly image?: ImageRef;
  readonly prompt?: RefinementPrompt;
}

export interface RefinementResult {
  readonly geometry: ExternalAiGeometry;
  readonly measurements?: readonly ExternalAiMeasurement[];
}

export type RefinementHook = (
  request: RefinementRequest,
) => RefinementResult | null | Promise<RefinementResult | null>;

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
  /** Renders or highlights an external-AI geometry overlay in the active viewport. */
  showOverlay?(overlay: ExternalAiGeometry): void | Promise<void>;
  /** Clears any active external-AI overlay. */
  clearOverlay?(): void | Promise<void>;
  /** Registers an interactive refinement hook and returns an unsubscribe callback. */
  registerRefinementHook?(hook: RefinementHook): Unsubscribe | void;
  /** Invokes registered refinement providers for a candidate and optional click/box prompt. */
  invokeRefinement?(
    candidate: Pick<RefinementRequest, 'candidateId' | 'geometry' | 'image'>,
    prompt?: RefinementPrompt,
  ): Promise<RefinementResult | null>;
}
