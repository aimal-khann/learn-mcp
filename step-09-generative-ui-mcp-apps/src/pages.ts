const SHARED_STYLES = `
  *, *::before, *::after { box-sizing: border-box; }
  :root {
    --bg: #f8fafc;
    --surface: #ffffff;
    --border: #e2e8f0;
    --border-strong: #cbd5e1;
    --text: #0f172a;
    --muted: #475569;
    --subtle: #64748b;
    --primary: #0f172a;
    --primary-hover: #1e293b;
    --danger: #b91c1c;
    --danger-bg: #fef2f2;
    --danger-border: #fecaca;
    --notice-bg: #f8fafc;
  }
  body {
    margin: 0;
    min-height: 100vh;
    padding: 24px 16px;
    display: grid;
    place-items: center;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    color: var(--text);
    background-color: var(--bg);
    background-image:
      linear-gradient(to right, rgba(15, 23, 42, 0.03) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(15, 23, 42, 0.03) 1px, transparent 1px);
    background-size: 28px 28px;
    -webkit-font-smoothing: antialiased;
  }
  .shell {
    width: 100%;
    max-width: 420px;
  }
  .brand {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    margin-bottom: 20px;
    color: var(--text);
    font-weight: 600;
    font-size: 1rem;
    letter-spacing: -0.01em;
  }
  .brand-mark {
    width: 28px;
    height: 28px;
    border-radius: 7px;
    background: var(--primary);
    color: #ffffff;
    display: grid;
    place-items: center;
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 28px;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05), 0 10px 24px -6px rgba(15, 23, 42, 0.06);
  }
  h1 {
    margin: 0 0 6px;
    font-size: 1.25rem;
    font-weight: 600;
    letter-spacing: -0.02em;
    text-align: center;
  }
  .subtitle {
    margin: 0 0 22px;
    color: var(--muted);
    font-size: 0.875rem;
    line-height: 1.45;
    text-align: center;
  }
  .tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    padding: 4px;
    background: #f1f5f9;
    border: 1px solid var(--border);
    border-radius: 8px;
    margin-bottom: 20px;
  }
  .tab {
    padding: 7px 10px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--muted);
    font-size: 0.85rem;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 0.15s, color 0.15s, box-shadow 0.15s;
  }
  .tab.active {
    background: var(--surface);
    color: var(--text);
    font-weight: 600;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
  }
  .field { margin-bottom: 14px; }
  label {
    display: block;
    font-size: 0.8rem;
    font-weight: 500;
    color: var(--text);
    margin-bottom: 6px;
  }
  input {
    width: 100%;
    padding: 9px 12px;
    border-radius: 8px;
    border: 1px solid var(--border-strong);
    background: var(--surface);
    color: var(--text);
    font-size: 0.9rem;
    outline: none;
    transition: border-color 0.15s, box-shadow 0.15s;
  }
  input:focus {
    border-color: var(--primary);
    box-shadow: 0 0 0 3px rgba(15, 23, 42, 0.08);
  }
  .btn {
    width: 100%;
    padding: 10px 14px;
    border-radius: 8px;
    border: 1px solid transparent;
    font-size: 0.9rem;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 0.15s, border-color 0.15s, opacity 0.15s;
  }
  .btn:disabled { opacity: 0.6; cursor: not-allowed; }
  .btn-primary {
    background: var(--primary);
    color: #ffffff;
  }
  .btn-primary:hover:not(:disabled) { background: var(--primary-hover); }
  .btn-secondary {
    background: var(--surface);
    color: var(--text);
    border-color: var(--border-strong);
  }
  .btn-secondary:hover:not(:disabled) { background: #f8fafc; }
  .err {
    margin-top: 12px;
    padding: 9px 12px;
    border-radius: 8px;
    background: var(--danger-bg);
    border: 1px solid var(--danger-border);
    color: var(--danger);
    font-size: 0.825rem;
    display: none;
  }
  .err.visible { display: block; }
  .hidden { display: none; }
  .scope-box {
    background: var(--notice-bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 14px 16px;
    margin-bottom: 16px;
  }
  .scope-title {
    margin: 0 0 10px;
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }
  .scope-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 8px;
  }
  .scope-item {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: 0.875rem;
    color: var(--text);
    line-height: 1.4;
  }
  .scope-check {
    flex: none;
    color: #0f172a;
    margin-top: 2px;
  }
  .disclaimer {
    margin: 0 0 20px;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: #ffffff;
    color: var(--subtle);
    font-size: 0.8rem;
    line-height: 1.45;
  }
  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  .footer {
    margin-top: 14px;
    text-align: center;
    font-size: 0.75rem;
    color: var(--subtle);
  }
`;

const BRAND_HEADER = `
  <div class="brand">
    <span class="brand-mark" aria-hidden="true">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
        <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
      </svg>
    </span>
    <span>Stockroom MCP</span>
  </div>
`;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function describeScope(scope: string): string {
  switch (scope) {
    case "openid":
      return "Verify your identity";
    case "profile":
      return "Access your name and workspace profile";
    case "email":
      return "Access your email address";
    case "offline_access":
      return "Maintain access when you are not actively using the app";
    default:
      return `Access permission: <code>${escapeHtml(scope)}</code>`;
  }
}

export function renderLoginPage(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sign in — Stockroom MCP</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <main class="shell">
    ${BRAND_HEADER}
    <section class="card">
      <h1>Sign in to your account</h1>
      <p class="subtitle">Authenticate to continue connecting your company workspace.</p>
      <div class="tabs" role="tablist">
        <button type="button" class="tab active" id="tabIn" role="tab" aria-selected="true">Sign In</button>
        <button type="button" class="tab" id="tabUp" role="tab" aria-selected="false">Create Account</button>
      </div>
      <form id="authForm">
        <div id="nameWrap" class="field hidden">
          <label for="name">Full name</label>
          <input id="name" type="text" autocomplete="name" placeholder="Aimal Khan" />
        </div>
        <div class="field">
          <label for="email">Email address</label>
          <input id="email" type="email" required autocomplete="email" placeholder="name@company.com" />
        </div>
        <div class="field">
          <label for="password">Password</label>
          <input id="password" type="password" required minlength="8" autocomplete="current-password" placeholder="Minimum 8 characters" />
        </div>
        <button type="submit" class="btn btn-primary" id="submitBtn">Sign In</button>
        <div class="err" id="errBox" role="alert"></div>
      </form>
    </section>
    <p class="footer">Secured with OAuth 2.1 &amp; PKCE</p>
  </main>
  <script>
    let mode = "signin";
    const tabIn = document.getElementById("tabIn");
    const tabUp = document.getElementById("tabUp");
    const nameWrap = document.getElementById("nameWrap");
    const passwordInput = document.getElementById("password");
    const submitBtn = document.getElementById("submitBtn");
    const errBox = document.getElementById("errBox");

    function showError(msg) {
      if (!msg) {
        errBox.textContent = "";
        errBox.classList.remove("visible");
      } else {
        errBox.textContent = msg;
        errBox.classList.add("visible");
      }
    }

    tabIn.onclick = () => {
      mode = "signin";
      tabIn.classList.add("active"); tabIn.setAttribute("aria-selected", "true");
      tabUp.classList.remove("active"); tabUp.setAttribute("aria-selected", "false");
      nameWrap.classList.add("hidden");
      passwordInput.setAttribute("autocomplete", "current-password");
      submitBtn.textContent = "Sign In";
      showError("");
    };
    tabUp.onclick = () => {
      mode = "signup";
      tabUp.classList.add("active"); tabUp.setAttribute("aria-selected", "true");
      tabIn.classList.remove("active"); tabIn.setAttribute("aria-selected", "false");
      nameWrap.classList.remove("hidden");
      passwordInput.setAttribute("autocomplete", "new-password");
      submitBtn.textContent = "Create Account";
      showError("");
    };

    document.getElementById("authForm").onsubmit = async (e) => {
      e.preventDefault();
      showError("");
      submitBtn.disabled = true;
      const originalText = submitBtn.textContent;
      submitBtn.textContent = mode === "signin" ? "Signing in..." : "Creating account...";

      try {
        const email = document.getElementById("email").value.trim();
        const password = passwordInput.value;
        const name = document.getElementById("name").value.trim() || email.split("@")[0];
        const endpoint = mode === "signin" ? "/api/auth/sign-in/email" : "/api/auth/sign-up/email";
        const oauthQuery = new URLSearchParams(window.location.search).get("oauth_query") || window.location.search.replace(/^\\?/, "");
        const body = mode === "signin"
          ? { email, password, ...(oauthQuery ? { oauth_query: oauthQuery } : {}) }
          : { name, email, password, ...(oauthQuery ? { oauth_query: oauthQuery } : {}) };

        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "include",
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showError(data.message || "Authentication failed. Please check your credentials.");
          submitBtn.disabled = false;
          submitBtn.textContent = originalText;
          return;
        }
        if (data.url || data.redirect) {
          window.location.href = data.url || data.redirect;
        } else if (window.location.search) {
          window.location.href = "/api/auth/oauth2/authorize" + window.location.search;
        } else {
          document.querySelector(".card").innerHTML =
            "<h1>Signed in</h1><p class='subtitle' style='margin-bottom:0'>Your session is active. You can close this tab and return to your MCP client.</p>";
        }
      } catch (err) {
        showError("Network error while signing in. Please try again.");
        submitBtn.disabled = false;
        submitBtn.textContent = originalText;
      }
    };
  </script>
</body>
</html>`;
}

export function renderConsentPage(scopes: string): string {
  const scopeItems = scopes
    .split(/\s+/)
    .filter(Boolean)
    .map(
      (s) =>
        `<li class="scope-item"><svg class="scope-check" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg><span>${describeScope(s)}</span></li>`,
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Authorization Request — Stockroom MCP</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <main class="shell">
    ${BRAND_HEADER}
    <section class="card">
      <h1>Authorization Request</h1>
      <p class="subtitle">An MCP client is requesting access to your Stockroom account and company workspace.</p>
      <div class="scope-box">
        <p class="scope-title">Requested permissions</p>
        <ul class="scope-list">${scopeItems || `<li class="scope-item"><span>Verify your identity</span></li>`}</ul>
      </div>
      <p class="disclaimer">By authorizing, you allow this client to access your workspace notes under your current role. You can revoke access at any time.</p>
      <div class="actions">
        <button type="button" class="btn btn-secondary" id="denyBtn">Deny</button>
        <button type="button" class="btn btn-primary" id="allowBtn">Authorize</button>
      </div>
      <div class="err" id="errBox" role="alert"></div>
    </section>
    <p class="footer">Secured with OAuth 2.1 &amp; PKCE</p>
  </main>
  <script>
    const allowBtn = document.getElementById("allowBtn");
    const denyBtn = document.getElementById("denyBtn");
    const errBox = document.getElementById("errBox");

    function showError(msg) {
      if (!msg) {
        errBox.textContent = "";
        errBox.classList.remove("visible");
      } else {
        errBox.textContent = msg;
        errBox.classList.add("visible");
      }
    }

    async function submitConsent(accept) {
      showError("");
      allowBtn.disabled = true;
      denyBtn.disabled = true;
      allowBtn.textContent = accept ? "Authorizing..." : "Authorize";
      denyBtn.textContent = accept ? "Deny" : "Denying...";

      try {
        const params = new URLSearchParams(window.location.search);
        const oauthQuery = params.get("oauth_query") || window.location.search.replace(/^\\?/, "");
        const scope = params.get("scope") || undefined;
        const res = await fetch("/api/auth/oauth2/consent" + window.location.search, {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ accept, oauth_query: oauthQuery || undefined, scope }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showError(data.message || "Authorization request failed.");
          allowBtn.disabled = false;
          denyBtn.disabled = false;
          allowBtn.textContent = "Authorize";
          denyBtn.textContent = "Deny";
          return;
        }
        const nextUrl = data.url || data.redirect || data.redirectURI;
        if (nextUrl) {
          window.location.href = nextUrl;
        } else {
          showError("Unexpected authorization response.");
          allowBtn.disabled = false;
          denyBtn.disabled = false;
          allowBtn.textContent = "Authorize";
          denyBtn.textContent = "Deny";
        }
      } catch (err) {
        showError("Network error while sending consent. Please try again.");
        allowBtn.disabled = false;
        denyBtn.disabled = false;
        allowBtn.textContent = "Authorize";
        denyBtn.textContent = "Deny";
      }
    }
    allowBtn.onclick = () => submitConsent(true);
    denyBtn.onclick = () => submitConsent(false);
  </script>
</body>
</html>`;
}
