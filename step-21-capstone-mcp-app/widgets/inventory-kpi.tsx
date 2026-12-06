import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { WIDGET_CSS } from "./theme";

interface KpiPayload {
  company?: string;
  skuCount?: number;
  totalUnits?: number;
  totalStockValue?: number;
  lowStockCount?: number;
  openPoCount?: number;
  openPoValue?: number;
  lowStockItems?: Array<{ sku: string; name: string; on_hand: number; reorder_point: number }>;
}

function InventoryKpiApp() {
  const [kpis, setKpis] = useState<KpiPayload>({});
  const [busy, setBusy] = useState(false);

  const { app } = useApp({
    appInfo: { name: "Stockroom Inventory KPIs", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const sc = result.structuredContent as KpiPayload | undefined;
        if (sc && typeof sc.skuCount === "number") setKpis(sc);
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  async function callTool(name: string, args: Record<string, unknown>) {
    if (!app) return;
    setBusy(true);
    try {
      await app.callServerTool({ name, arguments: args });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <style>{WIDGET_CSS}</style>
      <div className="card">
        <div className="header">
          <div>
            <h2>Inventory KPIs {kpis.company ? `— ${kpis.company}` : ""}</h2>
            <p className="subtitle">Real-time warehouse valuation & reorder alerts</p>
          </div>
          <span className={`badge ${(kpis.lowStockCount ?? 0) > 0 ? "badge-pending" : "badge-paid"}`}>
            {kpis.lowStockCount ?? 0} Low Stock
          </span>
        </div>

        <div className="kpi-grid">
          <div className="kpi">
            <div className="kpi-label">Total Stock Value</div>
            <div className="kpi-val">${(kpis.totalStockValue ?? 0).toFixed(2)}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Active SKUs / Units</div>
            <div className="kpi-val">{kpis.skuCount ?? 0} / {kpis.totalUnits ?? 0}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Open POs</div>
            <div className="kpi-val">{kpis.openPoCount ?? 0} (${(kpis.openPoValue ?? 0).toFixed(2)})</div>
          </div>
        </div>

        {(kpis.lowStockItems ?? []).length > 0 && (
          <div style={{ padding: "0 16px 12px" }}>
            <div className="kpi-label" style={{ marginBottom: 6 }}>Needs Reorder</div>
            {kpis.lowStockItems!.map((item) => (
              <div key={item.sku} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "4px 0", borderTop: "1px solid var(--border)" }}>
                <span><strong>{item.sku}</strong> {item.name}</span>
                <span>{item.on_hand} / {item.reorder_point}</span>
              </div>
            ))}
          </div>
        )}

        <div className="footer">
          <button className="btn" disabled={busy} onClick={() => callTool("list_inventory", { lowStockOnly: true })}>
            View Low Stock
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={() => callTool("open_reorder_form", {})}>
            Open Reorder Form
          </button>
        </div>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<InventoryKpiApp />);

