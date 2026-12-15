"use client";

import type { HealthResponse, Tenant } from "@/lib/api";

interface HeaderBarProps {
  tenants: Tenant[];
  activeTenant: Tenant | null;
  health: HealthResponse | null;
  onSelectTenant: (slug: string) => void;
}

export function HeaderBar({
  tenants,
  activeTenant,
  health,
  onSelectTenant,
}: HeaderBarProps) {
  const isHealthy = health?.status === "ok";
  const providerLabel = health?.aiService?.provider
    ? `${health.aiService.provider} · ${health.aiService.embedding_dim ?? 768}d`
    : "connecting…";

  return (
    <header className="top-bar">
      <div className="brand-group">
        <div className="brand-mark" aria-hidden="true">
          KA
        </div>
        <div>
          <div className="brand-title">Enterprise AI Knowledge Assistant</div>
          <div className="brand-subtitle">
            Tenant-Scoped RAG · pgvector · BullMQ Ingestion
          </div>
        </div>
      </div>

      <div className="header-controls">
        <div className="tenant-control">
          <label htmlFor="tenant-switcher" className="tenant-label">
            Tenant
          </label>
          <select
            id="tenant-switcher"
            className="tenant-select"
            value={activeTenant?.slug ?? ""}
            onChange={(e) => onSelectTenant(e.target.value)}
            disabled={tenants.length === 0}
          >
            {tenants.map((t) => (
              <option key={t.id} value={t.slug}>
                {t.name} ({t.slug})
              </option>
            ))}
          </select>
        </div>

        <div className="health-chip" id="system-health-status" title="Live backend and AI service status">
          <span className={`health-dot ${isHealthy ? "" : "degraded"}`} />
          <span>{providerLabel}</span>
        </div>
      </div>
    </header>
  );
}
