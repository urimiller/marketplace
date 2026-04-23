const app = document.querySelector("#app");

const state = {
  market: null,
  route: normalizeRoute(window.location.pathname),
  authChecked: false,
  session: null,
  wheelOpen: false,
  wheelSpinning: false,
  wheelRotation: 0,
  wheelResult: null,
  wheelSpinTimeout: null,
  wheelCloseTimeout: null,
  toast: "",
  loginForm: {
    username: "shop",
    password: ""
  },
  addProductModalOpen: false,
  editProductModalOpen: false,
  editingProductId: "",
  newProduct: {
    name: "",
    description: "",
    quantity: "12",
    price: "2.00",
    imageUrl: "",
    color: ""
  },
  audioContext: null,
  wheelAnimationFrame: null,
  wheelTickCursor: 0,
  wheelTargetRotation: 0,
  lastLuckySpinToken: "",
  socket: null,
  liveNow: Date.now(),
  refreshInFlight: false,
  lastSyncAt: 0,
  cert: {
    loaded: false,
    running: false,
    status: null,
    log: null,
    form: {
      domain: "",
      email: "",
      awsAccessKeyId: "",
      awsSecretAccessKey: "",
      awsRegion: "us-east-1",
    },
  },
};

const routeMeta = {
  shop: {
    title: "3D Video Prints",
    description: ""
  },
  admin: {
    title: "Cashier Control Desk",
    description: "One-tap sales, simple inventory, and live product creation for market day."
  }
};

async function boot() {
  await loadSession();
  if (state.session) {
    enforceRouteForRole();
    await loadState();
    connectSocket();
    if (state.session.role === "admin") {
      loadCertStatus();
    }
  }
  window.addEventListener("pointerdown", ensureAudioReady, { passive: true });
  render();
}

function normalizeRoute(pathname) {
  if (pathname.startsWith("/admin")) return "admin";
  return "shop";
}

async function loadSession() {
  try {
    const response = await fetch("/api/auth/session", { cache: "no-store" });
    const body = await response.json();
    state.session = body?.session || null;
  } catch {
    state.session = null;
  }
  state.authChecked = true;
}

async function loadState() {
  const response = await fetch("/api/state", { cache: "no-store" });
  if (response.status === 401) {
    handleUnauthorized();
    return;
  }
  state.market = await response.json();
  state.lastSyncAt = Date.now();
}

async function loadCertStatus() {
  try {
    const response = await fetch("/api/cert/status", { cache: "no-store" });
    if (!response.ok) return;
    const body = await response.json();
    state.cert.status = body.certStatus || null;
    state.cert.log = body.lastLog || null;
    if (body.config) {
      state.cert.form.domain = body.config.domain || "";
      state.cert.form.email = body.config.email || "";
      state.cert.form.awsRegion = body.config.awsRegion || "us-east-1";
    }
    state.cert.loaded = true;
  } catch {
    state.cert.loaded = true;
  }
}

function connectSocket() {
  if (!state.session) return;
  if (state.socket && state.socket.readyState <= 1) {
    state.socket.close();
  }
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  const socket = new WebSocket(`${protocol}://${window.location.host}`);
  state.socket = socket;

  socket.addEventListener("open", () => {
    state.lastSyncAt = Date.now();
  });

  socket.addEventListener("message", async (event) => {
    const message = JSON.parse(event.data);
    if (message.type !== "state") return;

    state.market = message.payload;
    state.lastSyncAt = Date.now();

    if (message.event === "sale.completed") {
      const luckyResult = message.luckyReveal || message.sale?.luckyResults?.[message.sale.luckyResults.length - 1] || null;
      console.info("[isa-market] sale.completed", {
        route: state.route,
        spinToken: luckyResult?.spinToken || null,
        saleId: message.sale?.id || null
      });
      if (luckyResult?.spinToken && luckyResult.spinToken !== state.lastLuckySpinToken) {
        console.info("[isa-market] opening lucky reveal", {
          route: state.route,
          spinToken: luckyResult.spinToken,
          prize: luckyResult.resolvedProductName
        });
        state.lastLuckySpinToken = luckyResult.spinToken;
        openWheel(luckyResult);
      }
      playSaleSound().catch(() => {});
      render();
      return;
    }

    render();
  });

  socket.addEventListener("close", () => {
    if (state.session) {
      setTimeout(connectSocket, 1500);
    }
  });
}

async function refreshLiveState({ reconnectSocket = false } = {}) {
  if (!state.authChecked || state.refreshInFlight) return;
  state.refreshInFlight = true;
  try {
    await loadSession();
    if (!state.session) {
      render();
      return;
    }
    await loadState();
    if (reconnectSocket || !state.socket || state.socket.readyState > 1) {
      connectSocket();
    }
    render();
  } catch (error) {
    console.warn("[isa-market] live refresh failed", error);
  } finally {
    state.refreshInFlight = false;
  }
}

function enforceRouteForRole() {
  if (!state.session) return;
  const targetRoute = state.session.role === "admin" ? (state.route === "admin" ? "admin" : "admin") : "shop";
  if (state.route !== targetRoute) {
    state.route = targetRoute;
  }
  const expectedPath = targetRoute === "admin" ? "/admin" : "/shop";
  if (window.location.pathname !== expectedPath) {
    window.history.replaceState({}, "", expectedPath);
  }
}

function handleUnauthorized() {
  state.session = null;
  state.market = null;
  state.authChecked = true;
  if (state.socket) {
    state.socket.close();
    state.socket = null;
  }
  window.history.replaceState({}, "", "/");
  state.route = "shop";
}

function render() {
  if (!state.authChecked) {
    app.innerHTML = `<main class="screen"><div class="shell"><div class="panel hero-copy"><h1>Loading login…</h1></div></div></main>`;
    return;
  }
  if (!state.session) {
    app.innerHTML = renderLogin();
    bindEvents();
    return;
  }
  if (!state.market) {
    app.innerHTML = `<main class="screen"><div class="shell"><div class="panel hero-copy"><h1>Loading market…</h1></div></div></main>`;
    return;
  }

  app.innerHTML = `
    <main class="screen ${state.route === "shop" ? "screen-shop" : ""}">
      <div class="shell">
        ${renderHero()}
        ${state.route === "shop" ? renderShop() : ""}
        ${state.route === "admin" ? renderAdmin() : ""}
        <div class="footer-note">ISA International School of Amsterdam Market Day</div>
      </div>
    </main>
    ${renderWheelOverlay()}
    ${renderAddProductModal()}
    ${renderEditProductModal()}
  `;

  bindEvents();
}

function renderHero() {
  const meta = routeMeta[state.route];
  const lucky = getProduct("lucky-block");
  const totals = state.market.totals;
  if (state.route === "shop") {
    return `
      <section class="hero hero-shop">
        <div class="panel hero-copy hero-copy-shop">
          <div class="hero-session-bar"><span class="eyebrow">Logged in as ${escapeHtml(state.session.username)}</span><button class="secondary-button logout-button" id="logout-button">Log Out</button></div>
          ${state.session.role === "admin" ? `<div class="nav-pills">${navPill("/shop", "Shop Wall", state.route === "shop")}${navPill("/admin", "Admin Desk", state.route === "admin")}</div>` : ""}
          <div class="store-marquee" aria-label="Fidget Toys Store">
            <span>3D Video Prints</span>
            <span>3D Video Prints</span>
          </div>
          <h1 class="store-title">3D Video Prints</h1>
          <div class="store-spark-line">
            <span class="store-dot"></span>
            <span>3D printed fidget toys store</span>
          </div>
        </div>
        <div class="panel hero-stats hero-stats-shop">
          ${statCard("Revenue", `€${formatMoney(totals.revenue)}`, `${state.market.totals.itemsSold} total sales`)}
          ${statCard("Lucky Win Rate", `${Math.round(totals.luckyWinRate * 100)}%`, `${totals.luckyNoPrizeCount} no-prize spins`)}
          ${statCard("Best Seller", escapeHtml(state.market.stats.bestSeller), `${state.market.stats.remainingUnits} prize units left`)}
          ${statCard("Live Pricing", `€${formatMoney(state.market.stats.averageKnownPrice)}`, "Average known-item price")}
        </div>
      </section>
    `;
  }
  return `
    <section class="hero">
      <div class="panel hero-copy">
        <div class="hero-session-bar"><span class="eyebrow">Logged in as ${escapeHtml(state.session.username)}</span><button class="secondary-button logout-button" id="logout-button">Log Out</button></div>
        <div class="eyebrow">ISA Market • Live on every iPad</div>
        <h1>${meta.title}</h1>
        <p>${meta.description} Prices rise as stock gets lower, and Lucky Block costs €${formatMoney(lucky.currentPrice)} with a fixed 25% no-prize chance.</p>
        ${state.session.role === "admin" ? `<div class="nav-pills">${navPill("/shop", "Shop Wall", state.route === "shop")}${navPill("/admin", "Admin Desk", state.route === "admin")}</div>` : ""}
      </div>
      <div class="panel hero-stats">
        ${statCard("Revenue", `€${formatMoney(totals.revenue)}`, `${state.market.totals.itemsSold} total sales`)}
        ${statCard("Lucky Win Rate", `${Math.round(totals.luckyWinRate * 100)}%`, `${totals.luckyNoPrizeCount} no-prize spins`)}
        ${statCard("Best Seller", escapeHtml(state.market.stats.bestSeller), `${state.market.stats.remainingUnits} prize units left`)}
        ${statCard("Live Pricing", `€${formatMoney(state.market.stats.averageKnownPrice)}`, "Average known-item price")}
      </div>
    </section>
  `;
}

function renderShop() {
  const productCount = Math.min(state.market.products.length, 6);
  const lastSale = getLastSale();
  const hotProduct = getHotProduct();
  return `
    <section class="panel shop-panel">
      <div class="hero-copy shop-banner-wrap">
        <div class="market-banner">
          <strong>Buy now before prices go up.</strong>
          <span>${getUrgencyLine()}</span>
        </div>
        <div class="shop-live-strip">
          <div class="live-pill live-pulse">Live Market</div>
          <div class="shop-live-copy">
            <strong>${lastSale ? `Last sold: ${escapeHtml(lastSale.summary)}` : "No sales yet"}</strong>
            <span>${lastSale ? `${timeAgo(lastSale.createdAt)} • €${formatMoney(lastSale.total)}` : "First shopper sale will appear here."}</span>
          </div>
          <div class="shop-live-copy align-right">
            <strong>${hotProduct ? `${escapeHtml(hotProduct.name)} is hot` : "Hot product updates live"}</strong>
            <span>${hotProduct ? `${hotProduct.soldCount} sold so far` : "Top seller will glow here."}</span>
          </div>
        </div>
      </div>
      <div class="hero-copy product-grid shop-product-grid products-${productCount}">${state.market.products.map(renderProductCard).join("")}</div>
    </section>
  `;
}

function renderAdmin() {
  return `
    <section class="admin-grid">
      <div class="admin-stack">
        <div class="panel admin-card action-card">
          <div class="admin-title">Quick Actions</div>
          <div class="action-buttons">
            <button class="secondary-button" id="open-add-product-modal">Add New Product</button>
          </div>
          ${state.toast ? `<div class="result-banner ${state.toast.includes("error") ? "loss" : "win"}">${escapeHtml(state.toast)}</div>` : ""}
        </div>

        <div class="panel admin-card">
          <div class="admin-title">Products For Sale</div>
          <div class="catalog-grid">
            ${state.market.products.map(renderCatalogCard).join("")}
          </div>
        </div>

        <div class="panel admin-card">
          <div class="admin-title">Purchase History</div>
          <div class="sales-list">
            ${state.market.recentSales.length ? state.market.recentSales.map(renderRecentSale).join("") : `<div class="muted">No sales yet.</div>`}
          </div>
        </div>
      </div>

      <div class="admin-stack">
        <div class="panel admin-card">
          <div class="admin-title">Inventory Controls</div>
          <div class="inventory-grid">
            ${knownProducts().map(renderInventoryControl).join("")}
          </div>
        </div>

        <div class="panel admin-card">
          <div class="admin-title">Lucky Block Rules</div>
          <div class="sales-list">
            <div class="inventory-row">
              <div>
                <strong>Lucky price</strong>
                <div class="muted">Auto-calculated from prize stock</div>
              </div>
              <strong>€${formatMoney(getProduct("lucky-block").currentPrice)}</strong>
            </div>
            <div class="inventory-row">
              <div>
                <strong>No Prize</strong>
                <div class="muted">Always fixed</div>
              </div>
              <strong>25%</strong>
            </div>
            <div class="inventory-row">
              <div>
                <strong>Prize pool</strong>
                <div class="muted">Weighted by remaining real products</div>
              </div>
              <strong>${getProduct("lucky-block").availablePrizeStock}</strong>
            </div>
          </div>
        </div>

        <div class="panel admin-card">
          <div class="admin-title">Admin Controls</div>
          <div class="sales-list">
            <button class="secondary-button" id="reset-sales-data">Reset Sales Only</button>
            <button class="secondary-button" id="reset-market">Reset Demo Data</button>
          </div>
        </div>

        ${renderCertPanel()}
      </div>
    </section>
  `;
}

function renderCertPanel() {
  if (!state.cert.loaded) {
    return `
      <div class="panel admin-card">
        <div class="admin-title">TLS Certificate</div>
        <div class="muted">Loading…</div>
      </div>
    `;
  }

  const { status, running, log, form } = state.cert;

  let statusHtml;
  if (!status || status.status === "unconfigured") {
    statusHtml = `<span class="muted">Not configured</span>`;
  } else if (status.status === "no_cert") {
    statusHtml = `<span style="color:#f97316;font-size:0.85rem;">No certificate yet — fill in the form and click Request Certificate</span>`;
  } else if (status.status === "active") {
    statusHtml = `<span style="color:#22c55e;font-size:0.85rem;">Active — ${status.daysLeft} days left (expires ${status.validTo?.slice(0, 10)})</span>`;
  } else if (status.status === "expired") {
    statusHtml = `<span style="color:#ef4444;font-size:0.85rem;">Expired — renew now</span>`;
  } else {
    statusHtml = `<span class="muted">${escapeHtml(status.status)}</span>`;
  }

  return `
    <div class="panel admin-card">
      <div class="admin-title">TLS Certificate — Let&#39;s Encrypt + Route53</div>
      <div class="sales-list">
        <div class="inventory-row">
          <strong>Status</strong>
          ${statusHtml}
        </div>
        <div class="form-grid" style="margin-top:12px;">
          <label class="field">
            <span>Domain</span>
            <input class="cash-input" id="cert-domain" value="${escapeHtml(form.domain)}" placeholder="market.example.com" />
          </label>
          <label class="field">
            <span>Let&#39;s Encrypt email</span>
            <input class="cash-input" id="cert-email" value="${escapeHtml(form.email)}" placeholder="you@example.com" />
          </label>
          <label class="field">
            <span>AWS Access Key ID</span>
            <input class="cash-input" id="cert-key-id" value="${escapeHtml(form.awsAccessKeyId)}" placeholder="AKIAIOSFODNN7EXAMPLE" autocomplete="off" />
          </label>
          <label class="field">
            <span>AWS Secret Access Key</span>
            <input class="cash-input" id="cert-key-secret" type="password" value="${escapeHtml(form.awsSecretAccessKey)}" placeholder="Secret key" autocomplete="off" />
          </label>
          <label class="field">
            <span>AWS Region</span>
            <input class="cash-input" id="cert-region" value="${escapeHtml(form.awsRegion)}" placeholder="us-east-1" />
          </label>
        </div>
        ${running ? `<div class="result-banner" style="margin-top:8px;">Running certbot, please wait (up to 2 min)…</div>` : ""}
        <div class="split modal-actions" style="margin-top:8px;">
          <div class="muted" style="font-size:0.8rem;">Credentials are stored in <code>data/cert-config.json</code>. Certs auto-renew when &lt;30 days remain.</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="secondary-button" id="cert-save" ${running ? "disabled" : ""}>Save Config</button>
            <button class="secondary-button" id="cert-issue" ${running ? "disabled" : ""}>Request Certificate</button>
            <button class="secondary-button" id="cert-renew" ${running ? "disabled" : ""}>Renew Now</button>
          </div>
        </div>
        ${log ? `<details style="margin-top:8px;"><summary class="muted" style="cursor:pointer;font-size:0.82rem;">Last certbot output</summary><pre style="font-size:0.7rem;overflow:auto;max-height:200px;background:#0f172a;padding:8px;border-radius:6px;white-space:pre-wrap;">${escapeHtml(log)}</pre></details>` : ""}
      </div>
    </div>
  `;
}

function renderLogin() {
  return `
    <main class="screen login-screen">
      <div class="login-shell">
        <section class="panel login-panel">
          <div class="eyebrow">Secure Market Login</div>
          <h1>3D Video Prints</h1>
          <p>Sign in as <strong>shop</strong> or <strong>admin</strong> to open the correct iPad view.</p>
          <div class="form-grid login-form-grid">
            <label class="field">
              <span>Username</span>
              <input class="cash-input" id="login-username" value="${escapeHtml(state.loginForm.username)}" placeholder="shop or admin" />
            </label>
            <label class="field">
              <span>Password</span>
              <input class="cash-input" id="login-password" type="password" value="${escapeHtml(state.loginForm.password)}" placeholder="Password" />
            </label>
          </div>
          ${state.toast ? `<div class="result-banner ${state.toast.includes("error") ? "loss" : "win"}" style="margin-top:18px;">${escapeHtml(state.toast)}</div>` : ""}
          <div class="split modal-actions">
            <div class="muted">Use the role that matches the screen you want to show.</div>
            <button class="primary-button" id="login-button">Log In</button>
          </div>
        </section>
      </div>
    </main>
  `;
}

function renderAddProductModal() {
  if (!state.addProductModalOpen) return `<div class="overlay"></div>`;
  const colorOptions = availableColorOptions();
  const selectedColor = state.newProduct.color || colorOptions[0] || "";

  return `
    <div class="overlay open">
      <div class="overlay-card modal-card">
        <div class="split">
          <div>
            <div class="section-title">Add New Product</div>
            <div class="value" style="font-size:2.2rem;">Create a product for sale</div>
          </div>
          <button class="secondary-button" id="cancel-add-product-modal">Cancel</button>
        </div>
        <div class="form-grid">
          <label class="field">
            <span>Name</span>
            <input class="cash-input" id="new-product-name" value="${escapeHtml(state.newProduct.name)}" placeholder="Product name" />
          </label>
          <label class="field field-span-2">
            <span>Description</span>
            <textarea class="cash-input text-area" id="new-product-description" placeholder="Short description for shoppers">${escapeHtml(state.newProduct.description)}</textarea>
          </label>
          <label class="field">
            <span>Quantity</span>
            <input class="cash-input" id="new-product-quantity" inputmode="numeric" value="${escapeHtml(state.newProduct.quantity)}" placeholder="12" />
          </label>
          <label class="field">
            <span>Starting price (0.25 - 4.00)</span>
            <input class="cash-input" id="new-product-price" inputmode="decimal" value="${escapeHtml(state.newProduct.price)}" placeholder="2.00" />
          </label>
          <label class="field">
            <span>Photo</span>
            <input class="cash-input file-input" id="new-product-image" type="file" accept="image/*" />
          </label>
          <div class="field field-span-2">
            <span>Wheel color</span>
            <div class="color-grid">
              ${renderColorOptions(colorOptions, selectedColor, "new-product-color")}
            </div>
          </div>
        </div>
        ${state.newProduct.imageUrl ? `<div class="preview-card"><img class="preview-image" src="${state.newProduct.imageUrl}" alt="New product preview" /></div>` : ""}
        <div class="split modal-actions">
          <div class="muted">The new product will appear on every screen immediately.</div>
          <button class="primary-button" id="confirm-add-product">Add Product</button>
        </div>
      </div>
    </div>
  `;
}

function renderEditProductModal() {
  if (!state.editProductModalOpen) return `<div class="overlay"></div>`;
  const product = getProduct(state.editingProductId);
  if (!product) return `<div class="overlay"></div>`;
  const colorOptions = availableColorOptions(product.id);

  return `
    <div class="overlay open">
      <div class="overlay-card modal-card">
        <div class="split">
          <div>
            <div class="section-title">Edit Product</div>
            <div class="value" style="font-size:2.2rem;">Update product details</div>
          </div>
          <button class="secondary-button" id="cancel-edit-product-modal">Cancel</button>
        </div>
        <div class="form-grid">
          <label class="field">
            <span>Name</span>
            <input class="cash-input" id="edit-product-name" value="${escapeHtml(product.name)}" placeholder="Product name" />
          </label>
          <label class="field field-span-2">
            <span>Description</span>
            <textarea class="cash-input text-area" id="edit-product-description" placeholder="Short description for shoppers">${escapeHtml(product.description || "")}</textarea>
          </label>
          <label class="field">
            <span>Total quantity</span>
            <input class="cash-input" id="edit-product-quantity" inputmode="numeric" value="${escapeHtml(String(product.initialStock))}" placeholder="12" />
          </label>
          <label class="field">
            <span>Starting price (0.25 - 4.00)</span>
            <input class="cash-input" id="edit-product-price" inputmode="decimal" value="${escapeHtml(formatMoney(product.basePrice))}" placeholder="2.00" />
          </label>
          <label class="field">
            <span>Replace photo</span>
            <input class="cash-input file-input" id="edit-product-image" type="file" accept="image/*" />
          </label>
          <div class="field field-span-2">
            <span>Wheel color</span>
            ${
              product.kind === "mystery"
                ? `<div class="locked-color-row"><span class="color-swatch-button selected" style="--swatch:${escapeHtml(product.color)}"></span><strong>Lucky Block always uses yellow</strong></div>`
                : `<div class="color-grid">${renderColorOptions(colorOptions, product.color, "edit-product-color")}</div>`
            }
          </div>
        </div>
        ${product.imageUrl ? `<div class="preview-card"><img class="preview-image" src="${product.imageUrl}" alt="Edit product preview" /></div>` : ""}
        <div class="split modal-actions">
          <div class="muted">Changes update the shopper wall immediately.</div>
          <button class="primary-button" id="confirm-edit-product">Save Changes</button>
        </div>
      </div>
    </div>
  `;
}

function bindEvents() {
  document.querySelector("#login-username")?.addEventListener("input", (event) => {
    state.loginForm.username = event.target.value;
  });
  document.querySelector("#login-password")?.addEventListener("input", (event) => {
    state.loginForm.password = event.target.value;
  });
  document.querySelector("#login-button")?.addEventListener("click", login);
  document.querySelector("#login-password")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") login();
  });
  document.querySelector("#logout-button")?.addEventListener("click", logout);

  document.querySelectorAll("[data-route]").forEach((node) => {
    node.addEventListener("click", (event) => {
      event.preventDefault();
      if (state.session?.role !== "admin") return;
      window.history.pushState({}, "", node.getAttribute("href"));
      state.route = normalizeRoute(window.location.pathname);
      render();
    });
  });

  document.querySelector("#open-add-product-modal")?.addEventListener("click", () => {
    state.addProductModalOpen = true;
    state.newProduct.color = availableColorOptions()[0] || "";
    render();
  });
  document.querySelector("#cancel-add-product-modal")?.addEventListener("click", closeAddProductModal);
  document.querySelector("#cancel-edit-product-modal")?.addEventListener("click", closeEditProductModal);

  bindNewProductForm();
  bindEditProductForm();

  document.querySelectorAll("[data-stock]").forEach((node) => {
    node.addEventListener("click", async () => {
      try {
        await post("/api/inventory", {
          productId: node.dataset.product,
          delta: Number(node.dataset.stock)
        });
        setToast("Inventory updated");
      } catch (error) {
        setToast(`error: ${error.message}`);
      }
      render();
    });
  });

  document.querySelectorAll("[data-delete-product]").forEach((node) => {
    node.addEventListener("click", async () => {
      const product = getProduct(node.dataset.deleteProduct);
      if (!product) return;
      if (!window.confirm(`Delete ${product.name}?`)) return;

      try {
        const response = await fetch(`/api/products/${encodeURIComponent(product.id)}`, {
          method: "DELETE"
        });
        if (response.status === 401) {
          handleUnauthorized();
          render();
          throw new Error("Your session expired. Please log in again.");
        }
        const raw = await response.text();
        let body = null;
        try {
          body = raw ? JSON.parse(raw) : null;
        } catch {
          body = null;
        }
        if (!response.ok || !body?.ok) {
          throw new Error(body?.message || `Request failed (${response.status})`);
        }
        state.market = body.state;
        setToast("Product deleted");
      } catch (error) {
        setToast(`error: ${error.message}`);
      }
      render();
    });
  });

  document.querySelectorAll("[data-edit-product]").forEach((node) => {
    node.addEventListener("click", () => {
      state.editingProductId = node.dataset.editProduct;
      state.editProductModalOpen = true;
      render();
    });
  });

  document.querySelectorAll("[data-sell-product]").forEach((node) => {
    node.addEventListener("click", async () => {
      await sellProduct(node.dataset.sellProduct);
    });
  });

  document.querySelectorAll("[data-cancel-sale]").forEach((node) => {
    node.addEventListener("click", async () => {
      const sale = state.market.recentSales.find((entry) => entry.id === node.dataset.cancelSale);
      if (!sale || sale.canceled) return;
      if (!window.confirm(`Cancel this sale and restore the inventory?\n\n${sale.summary}`)) return;
      try {
        const response = await post("/api/sale/cancel", { saleId: sale.id });
        state.market = response.state;
        setToast("Sale canceled");
      } catch (error) {
        setToast(`error: ${error.message}`);
      }
      render();
    });
  });

  document.querySelector("#reset-market")?.addEventListener("click", async () => {
    if (!window.confirm("Reset the full demo back to its default products and data?")) return;
    try {
      const response = await post("/api/reset", {});
      state.market = response.state;
      state.addProductModalOpen = false;
      state.editProductModalOpen = false;
      state.newProduct = { name: "", description: "", quantity: "12", price: "2.00", imageUrl: "", color: availableColorOptions()[0] || "" };
      setToast("Demo data reset");
    } catch (error) {
      setToast(`error: ${error.message}`);
    }
    render();
  });

  document.querySelector("#reset-sales-data")?.addEventListener("click", async () => {
    if (
      !window.confirm(
        "Reset all sales, totals, and inventory counts back to each product's original stock quantity?\n\nProducts and photos will be kept."
      )
    ) {
      return;
    }
    try {
      const response = await post("/api/reset-sales", {});
      state.market = response.state;
      state.addProductModalOpen = false;
      state.editProductModalOpen = false;
      state.editingProductId = "";
      setToast("Sales data reset and products kept");
    } catch (error) {
      setToast(`error: ${error.message}`);
    }
    render();
  });

  document.querySelector("#close-wheel")?.addEventListener("click", () => {
    if (state.wheelSpinning) return;
    stopWheelAnimation();
    state.wheelOpen = false;
    state.wheelResult = null;
    render();
  });

  // --- Cert management form ---
  document.querySelector("#cert-domain")?.addEventListener("input", (e) => { state.cert.form.domain = e.target.value; });
  document.querySelector("#cert-email")?.addEventListener("input", (e) => { state.cert.form.email = e.target.value; });
  document.querySelector("#cert-key-id")?.addEventListener("input", (e) => { state.cert.form.awsAccessKeyId = e.target.value; });
  document.querySelector("#cert-key-secret")?.addEventListener("input", (e) => { state.cert.form.awsSecretAccessKey = e.target.value; });
  document.querySelector("#cert-region")?.addEventListener("input", (e) => { state.cert.form.awsRegion = e.target.value; });

  document.querySelector("#cert-save")?.addEventListener("click", async () => {
    const { domain, email, awsAccessKeyId, awsSecretAccessKey, awsRegion } = state.cert.form;
    try {
      await post("/api/cert/config", { domain, email, awsAccessKeyId, awsSecretAccessKey, awsRegion });
      setToast("Certificate config saved");
      await loadCertStatus();
    } catch (error) {
      setToast(`error: ${error.message}`);
    }
    render();
  });

  document.querySelector("#cert-issue")?.addEventListener("click", async () => {
    const domain = state.cert.form.domain || state.cert.status?.domain || "the configured domain";
    if (!window.confirm(`Request a Let's Encrypt certificate for ${domain}?\n\nThis may take up to 2 minutes while certbot communicates with Route53.`)) return;
    state.cert.running = true;
    render();
    try {
      const response = await post("/api/cert/issue", {});
      state.cert.log = response.output || null;
      setToast("Certificate issued — nginx will reload automatically");
      await loadCertStatus();
    } catch (error) {
      state.cert.log = error.message;
      setToast(`error: ${error.message.slice(0, 100)}`);
    } finally {
      state.cert.running = false;
    }
    render();
  });

  document.querySelector("#cert-renew")?.addEventListener("click", async () => {
    if (!window.confirm("Force-renew the certificate now?")) return;
    state.cert.running = true;
    render();
    try {
      const response = await post("/api/cert/renew", {});
      state.cert.log = response.output || null;
      setToast("Certificate renewed — nginx reloading");
      await loadCertStatus();
    } catch (error) {
      state.cert.log = error.message;
      setToast(`error: ${error.message.slice(0, 100)}`);
    } finally {
      state.cert.running = false;
    }
    render();
  });
}

function bindNewProductForm() {
  const nameInput = document.querySelector("#new-product-name");
  const descriptionInput = document.querySelector("#new-product-description");
  const quantityInput = document.querySelector("#new-product-quantity");
  const priceInput = document.querySelector("#new-product-price");
  const imageInput = document.querySelector("#new-product-image");

  nameInput?.addEventListener("input", (event) => {
    state.newProduct.name = event.target.value;
  });
  descriptionInput?.addEventListener("input", (event) => {
    state.newProduct.description = event.target.value;
  });
  quantityInput?.addEventListener("input", (event) => {
    state.newProduct.quantity = event.target.value;
  });
  priceInput?.addEventListener("input", (event) => {
    state.newProduct.price = event.target.value;
  });
  imageInput?.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    state.newProduct.imageUrl = await readFileAsDataUrl(file);
    render();
  });
  document.querySelectorAll("[data-new-product-color]").forEach((node) => {
    node.addEventListener("click", () => {
      state.newProduct.color = node.dataset.newProductColor || "";
      render();
    });
  });

  document.querySelector("#confirm-add-product")?.addEventListener("click", addProduct);
}

function bindEditProductForm() {
  const imageInput = document.querySelector("#edit-product-image");
  imageInput?.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const product = getProduct(state.editingProductId);
    if (!product) return;
    product.imageUrl = await readFileAsDataUrl(file);
    render();
  });
  document.querySelectorAll("[data-edit-product-color]").forEach((node) => {
    node.addEventListener("click", () => {
      const product = getProduct(state.editingProductId);
      if (!product || product.kind !== "known") return;
      product.color = node.dataset.editProductColor || product.color;
      render();
    });
  });

  document.querySelector("#confirm-edit-product")?.addEventListener("click", editProduct);
}

async function sellProduct(productId) {
  if (!productId) return;
  try {
    const response = await post("/api/sale", {
      items: [{ productId, quantity: 1 }],
      cashReceivedCents: 10000
    });
    state.market = response.state;
    if (!response.sale.luckyResults?.length) {
      setToast(`Sale complete: ${getProduct(response.sale.lines[0].productId)?.name || "Item sold"}`);
      render();
    }
  } catch (error) {
    setToast(`error: ${error.message}`);
    render();
  }
}

async function addProduct() {
  const priceEuros = Number.parseFloat(state.newProduct.price);
  const quantity = Number.parseInt(state.newProduct.quantity, 10);

  try {
    const response = await post("/api/products", {
      name: state.newProduct.name,
      description: state.newProduct.description,
      initialStock: quantity,
      basePriceCents: Math.round(priceEuros * 100),
      imageUrl: state.newProduct.imageUrl || null,
      color: state.newProduct.color
    });
    state.market = response.state;
    state.addProductModalOpen = false;
    state.newProduct = { name: "", description: "", quantity: "12", price: "2.00", imageUrl: "", color: availableColorOptions()[0] || "" };
    setToast("Product added");
    render();
  } catch (error) {
    setToast(`error: ${error.message}`);
    render();
  }
}

async function editProduct() {
  const product = getProduct(state.editingProductId);
  if (!product) return;

  const name = document.querySelector("#edit-product-name")?.value || "";
  const description = document.querySelector("#edit-product-description")?.value || "";
  const quantity = Number.parseInt(document.querySelector("#edit-product-quantity")?.value || "0", 10);
  const priceEuros = Number.parseFloat(document.querySelector("#edit-product-price")?.value || "0");

  try {
    const response = await fetch(`/api/products/${encodeURIComponent(product.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        description,
        initialStock: quantity,
        basePriceCents: Math.round(priceEuros * 100),
        imageUrl: product.imageUrl || null,
        color: product.color
      })
    });
    if (response.status === 401) {
      handleUnauthorized();
      render();
      throw new Error("Your session expired. Please log in again.");
    }
    const raw = await response.text();
    const body = raw ? JSON.parse(raw) : null;
    if (!response.ok || !body?.ok) {
      throw new Error(body?.message || `Request failed (${response.status})`);
    }
    state.market = body.state;
    state.editProductModalOpen = false;
    state.editingProductId = "";
    setToast("Product updated");
    render();
  } catch (error) {
    setToast(`error: ${error.message}`);
    render();
  }
}

async function post(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (response.status === 401) {
    handleUnauthorized();
    render();
    throw new Error("Your session expired. Please log in again.");
  }
  const raw = await response.text();
  let body = null;

  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    throw new Error(body?.message || `Request failed (${response.status})`);
  }
  if (!body?.ok) {
    throw new Error(body?.message || "Request failed");
  }
  return body;
}

async function login() {
  try {
    const response = await post("/api/auth/login", {
      username: state.loginForm.username,
      password: state.loginForm.password
    });
    state.session = response.session;
    state.toast = "";
    state.loginForm.password = "";
    enforceRouteForRole();
    await loadState();
    connectSocket();
    render();
  } catch (error) {
    setToast(`error: ${error.message}`);
    render();
  }
}

async function logout() {
  try {
    await post("/api/auth/logout", {});
  } catch {
    // ignore
  }
  handleUnauthorized();
  state.toast = "";
  state.loginForm.password = "";
  render();
}

function closeAddProductModal() {
  state.addProductModalOpen = false;
  render();
}

function closeEditProductModal() {
  state.editProductModalOpen = false;
  state.editingProductId = "";
  render();
}

function openWheel(result) {
  stopWheelAnimation();

  state.wheelOpen = true;
  state.wheelSpinning = true;
  state.wheelResult = result;
  state.wheelRotation = 0;
  state.wheelTickCursor = 0;
  render();

  state.wheelTargetRotation =
    360 * 6 + winningAngle(wheelDisplaySegments(result), result.isNoPrize ? "no-prize" : result.resolvedProductId, result.landingRatio);
  startWheelAnimation(result);
}

async function ensureAudioReady() {
  if (!window.AudioContext && !window.webkitAudioContext) return null;
  if (!state.audioContext) {
    const Context = window.AudioContext || window.webkitAudioContext;
    state.audioContext = new Context();
  }
  if (state.audioContext.state === "suspended") {
    await state.audioContext.resume();
  }
  return state.audioContext;
}

async function playSaleSound() {
  try {
    const audioContext = await ensureAudioReady();
    if (!audioContext) return;

    const start = audioContext.currentTime;
    const master = audioContext.createGain();
    master.connect(audioContext.destination);
    master.gain.setValueAtTime(0.0001, start);
    master.gain.exponentialRampToValueAtTime(0.16, start + 0.01);
    master.gain.exponentialRampToValueAtTime(0.0001, start + 0.52);

    const coin = (time, freq) => {
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = "triangle";
      oscillator.frequency.setValueAtTime(freq, time);
      oscillator.frequency.exponentialRampToValueAtTime(freq * 1.9, time + 0.08);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(0.22, time + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.16);
      oscillator.connect(gain);
      gain.connect(master);
      oscillator.start(time);
      oscillator.stop(time + 0.16);
    };

    coin(start, 820);
    coin(start + 0.12, 1120);
    coin(start + 0.24, 920);
  } catch {
    // Ignore audio restrictions.
  }
}

function stopWheelAnimation() {
  if (state.wheelAnimationFrame) {
    cancelAnimationFrame(state.wheelAnimationFrame);
    state.wheelAnimationFrame = null;
  }
  if (state.wheelSpinTimeout) {
    clearTimeout(state.wheelSpinTimeout);
    state.wheelSpinTimeout = null;
  }
  if (state.wheelCloseTimeout) {
    clearTimeout(state.wheelCloseTimeout);
    state.wheelCloseTimeout = null;
  }
}

function startWheelAnimation(result) {
  const duration = 4800;
  const sliceAngle = 360 / 16;
  const startTime = performance.now();

  const tickForRotation = (rotation) => {
    while (rotation >= state.wheelTickCursor + sliceAngle) {
      state.wheelTickCursor += sliceAngle;
      const progress = Math.min(1, state.wheelTickCursor / Math.max(state.wheelTargetRotation, 1));
      const frequency = 1450 - progress * 720;
      playSpinTick(Math.max(420, frequency));
    }
  };

  const frame = (now) => {
    const elapsed = now - startTime;
    const progress = Math.min(1, elapsed / duration);
    const eased = 1 - Math.pow(1 - progress, 4);
    state.wheelRotation = state.wheelTargetRotation * eased;

    const wheel = document.querySelector(".wheel");
    if (wheel) {
      wheel.style.transform = `rotate(${state.wheelRotation}deg)`;
    }
    tickForRotation(state.wheelRotation);

    if (progress < 1) {
      state.wheelAnimationFrame = requestAnimationFrame(frame);
      return;
    }

    state.wheelAnimationFrame = null;
    state.wheelSpinning = false;
    state.wheelRotation = state.wheelTargetRotation;
    playWheelResultSound(result.isNoPrize ? "loss" : "win");
    setToast(result.isNoPrize ? "Lucky Block: no prize" : `Lucky Block won ${result.resolvedProductName}`);
    render();
    state.wheelCloseTimeout = setTimeout(() => {
      state.wheelOpen = false;
      state.wheelResult = null;
      state.wheelRotation = 0;
      render();
    }, 5000);
  };

  state.wheelAnimationFrame = requestAnimationFrame(frame);
}

async function playSpinTick(frequency = 1000) {
  try {
    const audioContext = await ensureAudioReady();
    if (!audioContext) return;

    const start = audioContext.currentTime;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();

    oscillator.type = "square";
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.028, start + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.045);

    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.05);
  } catch {
    // Ignore audio restrictions.
  }
}

async function playWheelResultSound(kind) {
  try {
    const audioContext = await ensureAudioReady();
    if (!audioContext) return;

    const start = audioContext.currentTime;
    const gain = audioContext.createGain();
    gain.connect(audioContext.destination);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.09, start + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);

    const tones =
      kind === "win"
        ? [
            [740, 0, 0.12, "triangle"],
            [988, 0.08, 0.12, "triangle"],
            [1480, 0.18, 0.18, "sine"]
          ]
        : [
            [330, 0, 0.16, "sine"],
            [262, 0.1, 0.18, "sine"],
            [196, 0.22, 0.28, "triangle"]
          ];

    for (const [freq, offset, duration, type] of tones) {
      const oscillator = audioContext.createOscillator();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(freq, start + offset);
      oscillator.connect(gain);
      oscillator.start(start + offset);
      oscillator.stop(start + offset + duration);
    }
  } catch {
    // Ignore audio restrictions.
  }
}

function winningAngle(segments, winnerId, landingRatio = 0.5) {
  const totalWeight = segments.reduce((sum, segment) => sum + segment.weight, 0);
  const pointerAngle = 135;
  let startAngle = 0;
  const matchingSlices = [];
  for (const segment of segments) {
    const segmentAngle = (segment.weight / totalWeight) * 360;
    if (segment.id === winnerId) {
      matchingSlices.push({
        startAngle,
        segmentAngle
      });
    }
    startAngle += segmentAngle;
  }
  if (matchingSlices.length) {
    const totalMatchingAngle = matchingSlices.reduce((sum, slice) => sum + slice.segmentAngle, 0);
    const safeRatio = Math.max(0.05, Math.min(0.95, Number(landingRatio || 0.5)));
    let targetAngle = totalMatchingAngle * safeRatio;
    for (const slice of matchingSlices) {
      if (targetAngle <= slice.segmentAngle) {
        const localRatio = targetAngle / slice.segmentAngle;
        const safeLocalRatio = 0.18 + localRatio * 0.64;
        return pointerAngle - (slice.startAngle + slice.segmentAngle * safeLocalRatio);
      }
      targetAngle -= slice.segmentAngle;
    }
    const fallbackSlice = matchingSlices[matchingSlices.length - 1];
    return pointerAngle - (fallbackSlice.startAngle + fallbackSlice.segmentAngle * 0.5);
  }
  return 360;
}

function knownProducts() {
  return state.market.products.filter((product) => product.kind === "known");
}

function availableColorOptions(excludeProductId = "") {
  if (!state.market?.productColors?.options?.length) return [];
  const luckyColor = (state.market.productColors.lucky || "").toLowerCase();
  const used = new Set(
    state.market.products
      .filter((product) => product.kind === "known" && product.id !== excludeProductId)
      .map((product) => String(product.color || "").toLowerCase())
  );

  return state.market.productColors.options.filter((color) => color !== luckyColor && !used.has(color));
}

function renderColorOptions(options, selectedColor, dataKey) {
  return options
    .map((color) => {
      const selected = String(selectedColor || "").toLowerCase() === color.toLowerCase();
      return `<button class="color-swatch-button ${selected ? "selected" : ""}" type="button" style="--swatch:${color}" data-${dataKey}="${color}" aria-label="Choose color ${color}"></button>`;
    })
    .join("");
}

function getProduct(productId) {
  return state.market.products.find((product) => product.id === productId);
}

function setToast(message) {
  state.toast = message;
}

function inventoryLabel(product) {
  if (product.isSoldOut) return "Sold out";
  if (product.urgency === "critical") return `Only ${product.remainingStock} left`;
  if (product.urgency === "low") return "Going fast";
  if (product.urgency === "medium") return "Halfway there";
  return "In stock";
}

function getUrgencyLine() {
  const critical = state.market.products.find((product) => product.urgency === "critical");
  if (critical) return `${critical.name} is nearly gone.`;
  return "Prices climb automatically as stock drops.";
}

function getLastSale() {
  return state.market.recentSales[0] || null;
}

function getHotProduct() {
  const hot = state.market.stats.hottestProduct;
  if (!hot?.id || hot.soldCount <= 0) return null;
  return hot;
}

function renderProductCard(product) {
  const hasPhoto = Boolean(product.imageUrl);
  const hotProduct = getHotProduct();
  const isHot = hotProduct?.id === product.id;
  const liveLabel =
    product.kind === "mystery"
      ? "25% no prize • 75% mystery win"
      : isHot
        ? `Hot in sales • ${product.soldCount} sold`
        : "Student-made product";
  return `
    <article class="product-card ${isHot ? "product-card-hot" : ""}">
      <div class="product-visual ${hasPhoto ? "photo" : ""}" style="${hasPhoto ? "" : `background: linear-gradient(140deg, ${product.color}, rgba(255,255,255,0.08));`}">
        ${
          hasPhoto
            ? `<img class="product-photo" src="${product.imageUrl}" alt="${escapeHtml(product.name)}" onerror="this.style.display='none'; this.nextElementSibling.style.display='block';" />
               <div class="product-fallback" style="display:none;">${productArt(product)}</div>`
            : productArt(product)
        }
        ${isHot ? `<div class="hot-corner">Hot</div>` : ""}
      </div>
      <div class="product-head">
        <div>
          <h2 class="product-name">${escapeHtml(product.name)}</h2>
          <p class="product-copy">${escapeHtml(product.description)}</p>
        </div>
        <span class="badge ${product.urgency}">${inventoryLabel(product)}</span>
      </div>
      <div class="price-row">
        <div>
          <div class="price">€${formatMoney(product.currentPrice)}</div>
          <div class="price-note">${product.currentPrice > product.basePrice ? "Price increased with demand" : "Starter price live now"}</div>
        </div>
        <div class="muted">${product.kind === "mystery" ? `${product.availablePrizeStock} prizes left` : `${product.remainingStock} left`}</div>
      </div>
      <div class="market-banner product-footer-banner" style="background: rgba(255,255,255,0.06); color: var(--text);">
        <span>${liveLabel}</span>
        <strong>${product.isSoldOut ? "Sold Out" : isHot ? "Popular now" : "Buy now"}</strong>
      </div>
    </article>
  `;
}

function renderCatalogCard(product) {
  const stockText =
    product.kind === "mystery"
      ? `${product.availablePrizeStock} prizes left`
      : `${product.remainingStock} left`;
  return `
    <div class="result-card">
      <div class="split">
        <strong>${escapeHtml(product.name)}</strong>
        <span class="badge ${product.urgency}">${product.kind === "mystery" ? "Auto" : `${product.remainingStock} left`}</span>
      </div>
      <div class="muted" style="margin-top:8px;">€${formatMoney(product.currentPrice)} ${product.kind === "mystery" ? "• Lucky Block" : ""}</div>
      <div class="muted" style="margin-top:8px;">${escapeHtml(product.description || "")}</div>
      <div class="muted" style="margin-top:8px;">${stockText}</div>
      <button class="primary-button product-sale-button" data-sell-product="${product.id}" style="margin-top:12px;" ${product.isSoldOut ? "disabled" : ""}>Sell ${escapeHtml(product.shortName)}</button>
      <button class="small-button" data-edit-product="${product.id}" style="margin-top:12px;">Edit Product</button>
      ${
        product.id !== "lucky-block"
          ? `<button class="small-button delete-button" data-delete-product="${product.id}" style="margin-top:12px;">Delete Product</button>`
          : ""
      }
    </div>
  `;
}

function renderInventoryControl(product) {
  return `
    <div class="result-card">
      <div class="split">
        <strong>${escapeHtml(product.shortName)}</strong>
        <span class="badge ${product.urgency}">${product.remainingStock} left</span>
      </div>
      <div class="quick-grid compact-grid" style="margin-top:12px;">
        <button class="small-button" data-stock="-1" data-product="${product.id}">-1</button>
        <button class="small-button" data-stock="1" data-product="${product.id}">+1</button>
      </div>
    </div>
  `;
}

function renderRecentSale(sale) {
  const canCancel = !sale.canceled && Array.isArray(sale.lines) && sale.lines.length > 0;
  return `
    <div class="sale-entry">
      <div>
        <strong>${escapeHtml(sale.summary)}</strong>
        <div class="muted">${sale.canceled ? `Canceled ${timeAgo(sale.canceledAt)}` : timeAgo(sale.createdAt)}</div>
      </div>
      <div class="sale-entry-actions">
        <strong>${sale.canceled ? "Canceled" : `€${formatMoney(sale.total)}`}</strong>
        ${canCancel ? `<button class="small-button" data-cancel-sale="${sale.id}">Cancel</button>` : ""}
      </div>
    </div>
  `;
}

function navPill(href, label, active) {
  return `<a class="pill ${active ? "active" : ""}" href="${href}" data-route>${label}</a>`;
}

function statCard(title, value, subvalue) {
  return `<div class="stat-card"><h3>${title}</h3><div class="value">${value}</div><div class="subvalue">${subvalue}</div></div>`;
}

function metricCard(title, value, subvalue) {
  return `<div class="panel metric-card"><h3>${title}</h3><div class="value">${value}</div><div class="subvalue">${subvalue}</div></div>`;
}

function renderWheelOverlay() {
  if (!state.wheelOpen || !state.wheelResult) return `<div class="overlay"></div>`;

  const result = state.wheelResult;
  const winningProduct = result.resolvedProductId ? getProduct(result.resolvedProductId) : null;
  const shopperMode = state.route === "shop";
  const decoratedSegments = decorateWheelSegments(result.wheelSegments);
  const displaySegments = buildDisplaySegments(decoratedSegments);
  const titleText = state.wheelSpinning ? "Lucky Block spinning" : result.isNoPrize ? "No Prize" : escapeHtml(winningProduct.name);
  const bannerText = result.isNoPrize ? "No prize this time" : shopperMode ? "Lucky Block winner" : "Pack this prize";
  return `
    <div class="overlay open">
      <div class="overlay-card">
        <div class="wheel-header">
          <div>
            <div class="section-title">${shopperMode ? "Lucky Block Reveal" : "Lucky Block Cashier Reveal"}</div>
            <div class="value wheel-title">${titleText}</div>
          </div>
          <div class="wheel-odds-note">25% no prize • 75% real prize</div>
        </div>
        <div class="wheel-wrap">
          <div class="wheel-rings"></div>
          <div class="wheel-landing-beam ${state.wheelSpinning ? "" : "active"}"></div>
          <div class="wheel-pointer"></div>
          <div class="wheel" style="background:${conicGradient(displaySegments)}; transform: rotate(${state.wheelRotation}deg);" data-spin-token="${escapeHtml(result.spinToken || "")}">
          </div>
          <div class="wheel-center-cap">Lucky<br/>Spin</div>
        </div>
        <div class="wheel-legend">
          ${decoratedSegments
            .map(
              (segment) => `
                <div class="legend-chip">
                  <span class="legend-swatch" style="background:${segment.color};"></span>
                  <strong>${escapeHtml(segment.label)}</strong>
                  <span>${Math.round(segment.chance * 100)}%</span>
                </div>
              `
            )
            .join("")}
        </div>
        ${state.wheelSpinning ? `<div class="spin-status-card" style="margin-top:18px;">Spinning for the Lucky Block result...</div>` : `<div class="result-banner ${result.isNoPrize ? "loss" : "win"}" style="margin-top:18px;">${bannerText}</div>`}
        ${state.wheelSpinning ? "" : renderWheelPrizePreview(result, winningProduct)}
        <div class="wheel-result-footer" style="margin-top:16px;">
          ${shopperMode ? `<div class="muted wheel-auto-close">${state.wheelSpinning ? "Spinning now..." : "Closing in 5 seconds..."}</div>` : `<button class="primary-button" id="close-wheel">${state.wheelSpinning ? "Spinning..." : "Packed It"}</button>`}
        </div>
      </div>
    </div>
  `;
}

function renderWheelPrizePreview(result, winningProduct) {
  if (result.isNoPrize) {
    return `
      <div class="wheel-prize-card loss" style="margin-top:18px;">
        <div class="wheel-emoji" aria-hidden="true">☹</div>
        <div>
          <div class="section-title">Lucky Block Result</div>
          <div class="wheel-prize-name">No prize this time</div>
        </div>
      </div>
    `;
  }

  if (!winningProduct) return "";

  const hasPhoto = Boolean(winningProduct.imageUrl);
  return `
    <div class="wheel-prize-card" style="margin-top:18px;">
      <div class="wheel-prize-visual ${hasPhoto ? "photo" : ""}" style="${hasPhoto ? "" : `background: linear-gradient(140deg, ${winningProduct.color}, rgba(255,255,255,0.08));`}">
        ${
          hasPhoto
            ? `<img class="product-photo" src="${winningProduct.imageUrl}" alt="${escapeHtml(winningProduct.name)}" onerror="this.style.display='none'; this.nextElementSibling.style.display='block';" />
               <div class="product-fallback" style="display:none;">${productArt(winningProduct)}</div>`
            : productArt(winningProduct)
        }
      </div>
      <div>
        <div class="section-title">Prize won</div>
        <div class="wheel-prize-name">${escapeHtml(winningProduct.name)}</div>
      </div>
    </div>
  `;
}

function productArt(product) {
  if (product.id === "minecraft-cube") return cubeSvg(product);
  if (product.id === "spiral-cone") return coneSvg(product);
  if (product.id === "lucky-block") return luckySvg(product);
  return genericSvg(product);
}

function cubeSvg(product) {
  return `
    <svg class="product-svg" viewBox="0 0 220 220" fill="none" aria-hidden="true">
      <rect x="42" y="24" width="64" height="64" rx="14" fill="${product.color}" />
      <rect x="114" y="24" width="64" height="64" rx="14" fill="${product.color}" />
      <rect x="42" y="96" width="64" height="64" rx="14" fill="${product.color}" />
      <rect x="114" y="96" width="64" height="64" rx="14" fill="${product.color}" />
      <rect x="60" y="44" width="12" height="18" rx="2" fill="#0d0f14" />
      <rect x="76" y="44" width="12" height="18" rx="2" fill="#0d0f14" />
      <path d="M62 74H88V82H74V90H62V74Z" fill="#0d0f14" />
      <rect x="132" y="44" width="12" height="18" rx="2" fill="#0d0f14" />
      <rect x="148" y="44" width="12" height="18" rx="2" fill="#0d0f14" />
      <path d="M134 74H160V82H146V90H134V74Z" fill="#0d0f14" />
      <rect x="60" y="116" width="12" height="18" rx="2" fill="#0d0f14" />
      <rect x="76" y="116" width="12" height="18" rx="2" fill="#0d0f14" />
      <path d="M62 146H88V154H74V162H62V146Z" fill="#0d0f14" />
      <rect x="132" y="116" width="12" height="18" rx="2" fill="#0d0f14" />
      <rect x="148" y="116" width="12" height="18" rx="2" fill="#0d0f14" />
      <path d="M134 146H160V154H146V162H134V146Z" fill="#0d0f14" />
    </svg>
  `;
}

function coneSvg(product) {
  return `
    <svg class="product-svg" viewBox="0 0 220 220" fill="none" aria-hidden="true">
      <path d="M110 24L174 170H46L110 24Z" fill="${product.color}" />
      <path d="M110 48L153 150H67L110 48Z" fill="rgba(255,255,255,0.18)" />
      <path d="M78 140C99 123 121 123 142 140" stroke="${product.accent}" stroke-width="12" stroke-linecap="round" />
      <path d="M70 120C96 99 124 99 150 120" stroke="${product.accent}" stroke-width="12" stroke-linecap="round" />
      <path d="M82 98C101 84 119 84 138 98" stroke="${product.accent}" stroke-width="12" stroke-linecap="round" />
    </svg>
  `;
}

function luckySvg(product) {
  return `
    <svg class="product-svg" viewBox="0 0 220 220" fill="none" aria-hidden="true">
      <rect x="40" y="40" width="140" height="140" rx="26" fill="${product.color}" />
      <rect x="92" y="62" width="36" height="96" rx="8" fill="${product.accent}" />
      <rect x="62" y="92" width="96" height="36" rx="8" fill="${product.accent}" />
      <circle cx="110" cy="110" r="18" fill="rgba(255,255,255,0.28)" />
    </svg>
  `;
}

function genericSvg(product) {
  return `
    <svg class="product-svg" viewBox="0 0 220 220" fill="none" aria-hidden="true">
      <rect x="50" y="50" width="120" height="120" rx="26" fill="${product.color}" />
      <path d="M74 110H146" stroke="${product.accent}" stroke-width="14" stroke-linecap="round" />
      <path d="M110 74V146" stroke="${product.accent}" stroke-width="14" stroke-linecap="round" />
    </svg>
  `;
}

function formatMoney(value) {
  return Number(value).toFixed(2);
}

function timeAgo(isoString) {
  const seconds = Math.max(1, Math.floor((state.liveNow - new Date(isoString).getTime()) / 1000));
  if (seconds < 60) return `${seconds} second${seconds === 1 ? "" : "s"} ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function escapeHtml(input) {
  return String(input)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function conicGradient(segments) {
  const totalWeight = segments.reduce((sum, segment) => sum + segment.weight, 0);
  let currentAngle = 0;
  return `conic-gradient(from -135deg, ${segments
    .map((segment) => {
      const segmentAngle = (segment.weight / totalWeight) * 360;
      const start = currentAngle;
      currentAngle += segmentAngle;
      const end = currentAngle;
      const separator = Math.min(1.5, segmentAngle * 0.14);
      const fillEnd = Math.max(start, end - separator);
      return `${segment.fill || segment.color} ${start}deg ${fillEnd}deg, rgba(7, 12, 24, 0.92) ${fillEnd}deg ${end}deg`;
    })
    .join(",")})`;
}

function wheelDisplaySegments(result) {
  return buildDisplaySegments(decorateWheelSegments(result.wheelSegments));
}

function buildDisplaySegments(segments) {
  if (!segments.length) return [];
  const totalSlots = 16;
  const totalWeight = segments.reduce((sum, segment) => sum + segment.weight, 0);
  const slotPlan = segments.map((segment) => {
    const rawSlots = (segment.weight / totalWeight) * totalSlots;
    return {
      segment,
      rawSlots,
      count: Math.max(1, Math.floor(rawSlots)),
      remainder: rawSlots - Math.floor(rawSlots)
    };
  });

  let assignedSlots = slotPlan.reduce((sum, entry) => sum + entry.count, 0);

  while (assignedSlots < totalSlots) {
    const next = [...slotPlan].sort((a, b) => b.remainder - a.remainder)[0];
    next.count += 1;
    next.remainder = 0;
    assignedSlots += 1;
  }

  while (assignedSlots > totalSlots) {
    const next = [...slotPlan]
      .filter((entry) => entry.count > 1)
      .sort((a, b) => a.remainder - b.remainder)[0];
    if (!next) break;
    next.count -= 1;
    assignedSlots -= 1;
  }

  const buckets = slotPlan.map(({ segment, count }) =>
    Array.from({ length: count }, (_item, index) => ({
      ...segment,
      weight: segment.weight / count,
      fill: segment.color
    }))
  );

  const displaySegments = [];
  while (buckets.some((bucket) => bucket.length)) {
    for (const bucket of buckets) {
      if (bucket.length) {
        displaySegments.push(bucket.shift());
      }
    }
  }

  return displaySegments;
}

function decorateWheelSegments(segments) {
  return segments.map((segment) => {
    if (segment.id === "no-prize") {
      return { ...segment, color: "#98a2b3", accent: "#667085", label: "No Prize" };
    }
    const product = getProduct(segment.id);
    return {
      ...segment,
      label: product?.name || segment.label,
      color: segment.color || product?.color || "#60a5fa",
      accent: product?.accent || segment.accent || segment.color || product?.color || "#1d4ed8"
    };
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const optimized = await optimizeImageDataUrl(String(reader.result || ""));
        resolve(optimized);
      } catch (error) {
        reject(error);
      }
    };
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });
}

function optimizeImageDataUrl(sourceDataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const maxSide = 1400;
      const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");

      if (!context) {
        resolve(sourceDataUrl);
        return;
      }

      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);

      const optimized = canvas.toDataURL("image/jpeg", 0.82);
      resolve(optimized);
    };
    image.onerror = () => reject(new Error("Could not process image."));
    image.src = sourceDataUrl;
  });
}

window.addEventListener("popstate", () => {
  state.route = normalizeRoute(window.location.pathname);
  render();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    refreshLiveState({ reconnectSocket: true });
  }
});

window.addEventListener("pageshow", () => {
  refreshLiveState({ reconnectSocket: true });
});

window.addEventListener("focus", () => {
  refreshLiveState({ reconnectSocket: true });
});

window.addEventListener("online", () => {
  refreshLiveState({ reconnectSocket: true });
});

setInterval(() => {
  state.liveNow = Date.now();
  if (state.market) {
    render();
  }
}, 10000);

setInterval(() => {
  if (!state.session || document.hidden) return;
  refreshLiveState();
}, 5000);

boot();
