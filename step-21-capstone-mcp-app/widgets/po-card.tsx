import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { WIDGET_CSS } from "./theme";

interface PoPayload {
  poId?: string;
  status?: string;
  totalCost?: number;
  notes?: string;
  supplier?: { supplierId: string; name: string; leadTimeDays: number; paymentTerms: string };
  items?: Array<{ line_number?: number; sku: string; name: string; quantity: number; unit_cost?: number; unitCost?: number }>;
}

function PoCardApp() {
  const [po, setPo] = useState<PoPayload>({});
  const [receiving, setReceiving] = useState(false);

  const { app } = useApp({
    appInfo: { name: "Stockroom Purchase Order Card", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const sc = result.structuredContent as PoPayload | undefined;
        if (sc?.poId) setPo(sc);
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  async function handleReceive() {
    if (!app || !po.poId) return;
    setReceiving(true);
    try {
      await app.callServerTool({ name: "receive_purchase_order", arguments: { poId: po.poId } });
    } finally {
      setReceiving(false);
    }
  }

  return (
    <>
      <style>{WIDGET_CSS}</style>
      <div className="card">
        <div className="header">
          <div>
            <h2>Purchase Order {po.poId ?? "—"}</h2>
            <p className="subtitle">
              {po.supplier ? `${po.supplier.name} · ${po.supplier.paymentTerms} · ${po.supplier.leadTimeDays}d lead` : "Supplier details"}
            </p>
          </div>
          <span className={`badge ${po.status === "received" ? "badge-paid" : "badge-pending"}`}>
            {po.status ?? "submitted"}
          </span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>SKU</th>
                <th>Product</th>
                <th className="num">Qty</th>
                <th className="num">Unit Cost</th>
              </tr>
            </thead>
            <tbody>
              {(po.items ?? []).map((item, idx) => (
                <tr key={`${item.sku}-${idx}`}>
                  <td><strong>{item.sku}</strong></td>
                  <td>{item.name}</td>
                  <td className="num">{item.quantity}</td>
                  <td className="num">${Number(item.unit_cost ?? item.unitCost ?? 0).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="footer">
          <strong>Total: ${(po.totalCost ?? 0).toFixed(2)}</strong>
          {po.status !== "received" && po.status !== "cancelled" && po.poId && (
            <button className="btn btn-primary" disabled={receiving} onClick={handleReceive}>
              {receiving ? "Receiving..." : "Mark Received (Restock)"}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<PoCardApp />);

