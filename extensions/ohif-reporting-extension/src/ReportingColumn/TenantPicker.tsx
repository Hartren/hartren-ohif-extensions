import React, { useState } from 'react';
import { TENANT_LIST_LABEL, TENANT_OPEN_FAILED, tenantLabel, type ViewerTenant } from './viewerAuth';

/**
 * Tenant choice for the viewer's own sign-in: one button per tenant. The viewer
 * starts the Hartren session for the picked tenant; this shows only names (or ids), never a token.
 */
export default function TenantPicker({
  tenants,
  onSelect,
}: {
  tenants: ViewerTenant[];
  onSelect: (tenantId: string) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const pick = async (id: string) => {
    if (busy) {
      return;
    }
    setBusy(id);
    setFailed(false);
    const ok = await onSelect(id);
    setBusy(null);
    setFailed(!ok);
  };
  return (
    <div className="rpt-tenant-picker" data-cy="reporting-tenant-picker">
      <ul role="list" aria-label={TENANT_LIST_LABEL}>
        {tenants.map(tenant => (
          <li key={tenant.id}>
            <button
              type="button"
              className="rpt-outline-button rpt-tenant-button"
              aria-busy={busy === tenant.id}
              disabled={busy !== null}
              onClick={() => void pick(tenant.id)}
            >
              {tenantLabel(tenant)}
            </button>
          </li>
        ))}
      </ul>
      {failed && (
        <p className="rpt-starting-hint" role="alert">
          {TENANT_OPEN_FAILED}
        </p>
      )}
    </div>
  );
}
