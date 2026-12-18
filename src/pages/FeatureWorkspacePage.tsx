import React from 'react';
import { Shield, Terminal } from 'lucide-react';
import type { FeatureHeadingDef } from '../config/featureCatalog.ts';
import { SuperAdminPage } from './SuperAdminPage.tsx';
import { SuperAdminOpsPage } from './SuperAdminOpsPage.tsx';
import { DeveloperPage } from './DeveloperPage.tsx';
import { DeveloperOpsPage } from './DeveloperOpsPage.tsx';

interface Props {
  page: FeatureHeadingDef;
}

export function FeatureWorkspacePage({ page }: Props) {
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <section className="dashboard-header-panel">
        <div className="header-left">
          <div className="greeting-row">
            <span className="greeting-pill">
              <span className="live-pulse" />
              {page.panel === 'superadmin' ? (
                <>
                  <Shield size={13} style={{ display: 'inline', marginRight: 5 }} />
                  Super Admin Panel
                </>
              ) : (
                <>
                  <Terminal size={13} style={{ display: 'inline', marginRight: 5 }} />
                  Developer Panel
                </>
              )}
            </span>
          </div>
          <h2 className="welcome-heading" style={{ fontWeight: 700 }}>{page.title}</h2>
          <p className="summary-subtext">{page.description}</p>
        </div>
      </section>

      {page.studio === 'sa-core' && (
        <SuperAdminPage initialTab={page.initialTab} lockedTab focusSection={page.focusSection} />
      )}
      {page.studio === 'sa-ops' && (
        <SuperAdminOpsPage initialTab={page.initialTab} lockedTab focusSection={page.focusSection} />
      )}
      {page.studio === 'dev-core' && (
        <DeveloperPage initialTab={page.initialTab} lockedTab focusSection={page.focusSection} />
      )}
      {page.studio === 'dev-ops' && (
        <DeveloperOpsPage initialTab={page.initialTab} lockedTab focusSection={page.focusSection} />
      )}
    </div>
  );
}
