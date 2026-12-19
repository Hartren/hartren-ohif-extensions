import React from 'react';
import { FhircastStatusBar } from '@hartren/reporting-ui';
import { useOhifFhircast } from '../sdk/useOhifFhircast';
import './FhircastStatus.css';

/** The FHIRcast status under the Reporting header: which hub Reporting follows, and the study it has open. */
export default function FhircastStatus({ servicesManager }: { servicesManager: unknown }) {
  const session = useOhifFhircast(servicesManager);
  return session ? <FhircastStatusBar session={session} /> : null;
}
