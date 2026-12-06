import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { WIDGET_CSS } from "./theme";

interface FormPayload {
  company?: string;
  suppliers?: Array<{ supplier_id: string; name: string; payment_terms: string }>;
  products?: Array<{ sku: string; name: string; unit_cost: number; on_hand: number; reorder_point: number }>;
  createdPo?: { poId: string; totalCost: number; status: string };
}

function ReorderFormApp() {
  const [payload, setPayload] = useState<FormPayload>({});
  const [supplierId, setSupplierId] = useState("SUP-01");
  const [sku, setSku] = useState("SKU-101");
  const [qty, setQty] = useState(15);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const { app } = useApp({
    appInfo: { name: "Stockroom Reorder Form", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const sc = result.structuredContent as FormPayload | undefined;
        if (sc) {
          setPayload((prev) => ({ ...prev, ...sc }));
          if (sc.suppliers?.[0]) setSupplierId(sc.suppliers[0].supplier_id);
          if (sc.products?.[0]) setSku(sc.products[0].sku);
        }
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  async function submitPo(e: React.FormEvent) {
    e.preventDefault();
    if (!app) return;
    setSubmitting(true);
    try {
      await app.callServerTool({
        name: "create_purchase_order",
        arguments: {
          supplierId,
          notes: notes || undefined,
          items: [{ sku, quantity: Number(qty) }],
        },
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <style>{WIDGET_CSS}</style>
      <div className="card">
        <div className="header">
          <div>
            <h2>Reorder Purchase Order {payload.company ? `— ${payload.company}` : ""}</h2>
            <p className="subtitle">Create a supplier PO with unit cost locked at order time</p>
          </div>
        </div>
        {payload.createdPo ? (
          <div style={{ padding: 16 }}>
            <span className="badge badge-paid">
              Created {payload.createdPo.poId} · ${payload.createdPo.totalCost.toFixed(2)} ({payload.createdPo.status})
            </span>
          </div>
        ) : (
          <form onSubmit={submitPo} style={{ padding: 16, display: "grid", gap: 10 }}>
            <label>
              <div className="kpi-label">Supplier</div>
              <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} style={{ width: "100%", padding: 8 }}>
                {(payload.suppliers ?? [{ supplier_id: "SUP-01", name: "Indus Valley Grains", payment_terms: "Net 15" }]).map((s) => (
                  <option key={s.supplier_id} value={s.supplier_id}>
                    {s.name} ({s.payment_terms})
                  </option>
                ))}
              </select>
            </label>
            <label>
              <div className="kpi-label">Product SKU</div>
              <select value={sku} onChange={(e) => setSku(e.target.value)} style={{ width: "100%", padding: 8 }}>
                {(payload.products ?? [{ sku: "SKU-101", name: "Basmati Rice 25kg", unit_cost: 42, on_hand: 8, reorder_point: 15 }]).map((p) => (
                  <option key={p.sku} value={p.sku}>
                    {p.sku} — {p.name} (On hand: {p.on_hand})
                  </option>
                ))}
              </select>
            </label>
            <label>
              <div className="kpi-label">Quantity</div>
              <input type="number" min={1} max={10000} value={qty} onChange={(e) => setQty(Number(e.target.value))} style={{ width: "100%", padding: 8 }} />
            </label>
            <label>
              <div className="kpi-label">Notes</div>
              <input type="text" placeholder="Optional delivery note..." value={notes} onChange={(e) => setNotes(e.target.value)} style={{ width: "100%", padding: 8 }} />
            </label>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? "Submitting PO..." : "Submit Purchase Order"}
            </button>
          </form>
        )}
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<ReorderFormApp />);

