export const WIDGET_CSS = `
  *, *::before, *::after { box-sizing: border-box; }
  :root {
    --bg: var(--color-background-primary, #ffffff);
    --bg-muted: var(--color-background-secondary, #f8fafc);
    --border: var(--color-border-primary, #e2e8f0);
    --text: var(--color-text-primary, #0f172a);
    --muted: var(--color-text-secondary, #475569);
    --accent: #0f172a;
    --accent-text: #ffffff;
    --bar: #1e293b;
    --bar-muted: #e2e8f0;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: var(--color-background-primary, #0f172a);
      --bg-muted: var(--color-background-secondary, #1e293b);
      --border: var(--color-border-primary, #334155);
      --text: var(--color-text-primary, #f8fafc);
      --muted: var(--color-text-secondary, #94a3b8);
      --accent: #f8fafc;
      --accent-text: #0f172a;
      --bar: #e2e8f0;
      --bar-muted: #334155;
    }
  }
  body {
    margin: 0;
    padding: 14px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    color: var(--text);
    background: var(--bg);
    font-size: 13px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
  }
  .card {
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--bg);
    overflow: hidden;
  }
  .header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-muted);
  }
  .title {
    font-size: 14px;
    font-weight: 600;
    margin: 0;
    letter-spacing: -0.01em;
  }
  .sub {
    font-size: 12px;
    color: var(--muted);
    margin: 2px 0 0;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  .tabs {
    display: inline-flex;
    padding: 2px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--bg);
    gap: 2px;
  }
  .tab {
    border: 0;
    background: transparent;
    color: var(--muted);
    padding: 4px 10px;
    border-radius: 5px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .tab.active {
    background: var(--accent);
    color: var(--accent-text);
  }
  .input, .select {
    padding: 6px 10px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    font-size: 12.5px;
    outline: none;
  }
  .btn {
    padding: 6px 12px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn:disabled { opacity: 0.55; cursor: not-allowed; }
  .btn-primary {
    background: var(--accent);
    color: var(--accent-text);
    border-color: transparent;
  }
  .table-wrap { overflow-x: auto; }
  table {
    width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  th, td {
    text-align: left;
    padding: 9px 14px;
    border-bottom: 1px solid var(--border);
  }
  th {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
    font-weight: 600;
  }
  tr:last-child td { border-bottom: 0; }
  .num { text-align: right; }
  .badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    text-transform: capitalize;
  }
  .badge-paid { background: rgba(16, 185, 129, 0.14); color: #059669; }
  .badge-pending { background: rgba(245, 158, 11, 0.16); color: #b45309; }
  .badge-refunded { background: rgba(239, 68, 68, 0.14); color: #dc2626; }
  .footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px 16px;
    border-top: 1px solid var(--border);
    background: var(--bg-muted);
    font-size: 12px;
    color: var(--muted);
  }
  .kpis {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
  }
  .kpi {
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg-muted);
  }
  .kpi-label { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.03em; }
  .kpi-val { font-size: 16px; font-weight: 700; margin-top: 2px; font-variant-numeric: tabular-nums; }
  .chart-area { padding: 14px 16px; display: grid; gap: 10px; }
  .bar-row {
    display: grid;
    grid-template-columns: 140px 1fr 78px;
    gap: 10px;
    align-items: center;
    font-size: 12.5px;
  }
  .bar-label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
  .bar-track { height: 10px; border-radius: 999px; background: var(--bar-muted); overflow: hidden; }
  .bar-fill { height: 100%; border-radius: 999px; background: var(--bar); transition: width 0.25s ease; }
  .bar-val { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
  .form-body { padding: 14px 16px; display: grid; gap: 12px; }
  .grid-3 { display: grid; grid-template-columns: 1.4fr 1fr 0.9fr; gap: 10px; }
  @media (max-width: 560px) { .grid-3, .kpis { grid-template-columns: 1fr; } }
  .field label { display: block; font-size: 11.5px; font-weight: 600; color: var(--muted); margin-bottom: 4px; }
  .field .input, .field .select { width: 100%; }
  .line-row { display: grid; grid-template-columns: 1fr 84px auto; gap: 8px; align-items: center; }
  .alert-err { padding: 8px 12px; border-radius: 7px; background: rgba(239,68,68,0.12); color: #dc2626; font-size: 12.5px; }
  .alert-ok { padding: 10px 12px; border-radius: 7px; background: rgba(16,185,129,0.12); color: #059669; font-size: 12.5px; }
`;

