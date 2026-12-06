import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { WIDGET_CSS } from "./theme";

interface PlanPayload {
  company?: string;
  planId?: string;
  planName?: string;
  status?: string;
  monthlyPriceUsd?: number;
  month?: string;
  usedCalls?: number;
  monthlyLimit?: number;
  remainingCalls?: number;
}

function PlanStatusApp() {
  const [plan, setPlan] = useState<PlanPayload>({});
  const [refreshing, setRefreshing] = useState(false);

  const { app } = useApp({
    appInfo: { name: "Stockroom Plan & Usage", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const sc = result.structuredContent as PlanPayload | undefined;
        if (sc?.planId) setPlan(sc);
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  const used = plan.usedCalls ?? 0;
  const limit = Math.max(plan.monthlyLimit ?? 50, 1);
  const pct = Math.min(100, Math.round((used / limit) * 100));

  async function handleRefresh() {
    if (!app) return;
    setRefreshing(true);
    try {
      await app.callServerTool({ name: "get_my_plan", arguments: {} });
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <>
      <style>{WIDGET_CSS}</style>
      <div className="card">
        <div className="header">
          <div>
            <h2>{plan.planName ?? "Free"} Plan {plan.company ? `— ${plan.company}` : ""}</h2>
            <p className="subtitle">
              Billing period {plan.month ?? "current"} · ${(plan.monthlyPriceUsd ?? 0)}/mo
            </p>
          </div>
          <span className={`badge ${plan.status === "active" ? "badge-paid" : "badge-pending"}`}>
            {plan.status ?? "active"}
          </span>
        </div>

        <div className="kpi-grid">
          <div className="kpi">
            <div className="kpi-label">Calls Used</div>
            <div className="kpi-val">{used}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Monthly Limit</div>
            <div className="kpi-val">{limit}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Remaining</div>
            <div className="kpi-val">{plan.remainingCalls ?? Math.max(0, limit - used)}</div>
          </div>
        </div>

        <div style={{ padding: "0 16px 14px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
            <span className="muted">Monthly quota</span>
            <span>{pct}%</span>
          </div>
          <div className="bar-track" style={{ height: 10 }}>
            <div className="bar-fill" style={{ width: `${pct}%` }} />
          </div>
          <p className="subtitle" style={{ marginTop: 10 }}>
            <strong>Upgrade options:</strong> Pro ($29/mo · 1,000 credits) or Ultra ($99/mo · 5,000 credits).
            Ask the assistant to run <code>upgrade_plan</code> with <code>pro</code> or <code>ultra</code> (opens Stripe Checkout outside the chat).
          </p>
        </div>

        <div className="footer">
          <button className="btn" disabled={refreshing} onClick={handleRefresh}>
            {refreshing ? "Refreshing..." : "Refresh Usage"}
          </button>
        </div>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<PlanStatusApp />);

