// The parts of the Hartren packages the Reporting extension uses for FHIRcast. The Reporting UI
// package ships a UMD bundle without type declarations, so they are declared here.
declare module '@hartren/reporting-ui' {
  import type * as React from 'react';

  export interface FhircastStatusSession {
    readonly status: { readonly kind: string };
    subscribe(listener: (status: any) => void): () => void;
    stop(): Promise<void>;
    retry(): Promise<void>;
    dismissClosed(): void;
  }
  export function FhircastStatusBar(props: { session: FhircastStatusSession | null | undefined }): React.ReactElement | null;
}
