import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore,
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  onSnapshot,
  getDocs,
  query,
  orderBy,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// Your Firebase Configuration
const firebaseConfig = {
  apiKey: "AIzaSyBvZYcchHho5esZsbdK71DVUUvK5g6KvZw",
  authDomain: "atk-inventory-system.firebaseapp.com",
  projectId: "atk-inventory-system",
  storageBucket: "atk-inventory-system.firebasestorage.app",
  messagingSenderId: "224277767751",
  appId: "1:224277767751:web:fa80f2d4eeef788e88b362"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const inventoryCol = collection(db, "motorcycles");
const transfersCol = collection(db, "transfers");
const salesCol = collection(db, "sales");
const usersCol = collection(db, "users");

// State
let currentUser = null;
let allItems = [];
let allTransfers = [];
let allSales = [];
let allUsers = [];
let transferCart = [];
let barcodePrintQueue = [];
let scannedCodes = new Set();
let html5QrScanner = null;

const ROLE_LABELS = {
  finance: "Finance (Full Access)",
  warehouse: "Warehouse",
  salesman: "Salesman (Mobile App UI)",
  taker: "Stock Taker (Scan Only)"
};

// ==========================================
// UNIVERSAL DATE FORMATTER
// ==========================================
function formatDDMMYY(dateInput) {
  if (dateInput === null || dateInput === undefined || dateInput === "") {
    const now = new Date();
    const d = String(now.getDate()).padStart(2, "0");
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const y = String(now.getFullYear()).slice(-2);
    return `${d}/${m}/${y}`;
  }

  const numVal = Number(dateInput);
  if (
    !Number.isNaN(numVal) &&
    numVal > 20000 &&
    numVal < 90000 &&
    !String(dateInput).includes("/") &&
    !String(dateInput).includes("-")
  ) {
    const utcDays = Math.floor(numVal - 25569);
    const dateObj = new Date(utcDays * 86400 * 1000);
    const d = String(dateObj.getUTCDate()).padStart(2, "0");
    const m = String(dateObj.getUTCMonth() + 1).padStart(2, "0");
    const y = String(dateObj.getUTCFullYear()).slice(-2);
    return `${d}/${m}/${y}`;
  }

  const str = String(dateInput).trim();

  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(str)) {
    const [yyyy, mm, dd] = str.slice(0, 10).split("-");
    return `${dd.padStart(2, "0")}/${mm.padStart(2, "0")}/${yyyy.slice(-2)}`;
  }

  if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}$/.test(str)) {
    const parts = str.split(/[\/\-]/);
    return `${parts[0].padStart(2, "0")}/${parts[1].padStart(2, "0")}/${parts[2].slice(-2)}`;
  }

  return str;
}

function setTodayInputs() {
  const today = new Date().toISOString().split("T")[0];
  document.getElementById("arrival-date").value = today;
  document.getElementById("transfer-date").value = today;
  document.getElementById("sale-date").value = today;
}

function isValidItemCode(code) {
  return typeof code === "string" && code.length === 9 && !/\s/.test(code);
}

function showRejected(messages) {
  const box = document.getElementById("rejected-box");
  const list = document.getElementById("rejected-list");
  list.innerHTML = messages.map((m) => `<li>${m}</li>`).join("");
  box.classList.remove("hidden");
  box.scrollIntoView({ behavior: "smooth" });
}

document.getElementById("close-rejected").addEventListener("click", () => {
  document.getElementById("rejected-box").classList.add("hidden");
});

// ==========================================
// DYNAMIC LOGIN & DEFAULT USER SEEDING (admin & taker1)
// ==========================================
async function ensureDefaultUsersExist() {
  try {
    const snap = await getDocs(usersCol);
    const existingNames = new Set();
    snap.forEach((d) => existingNames.add((d.data().username || "").toLowerCase()));

    if (!existingNames.has("admin")) {
      await addDoc(usersCol, {
        username: "admin",
        password: "1234",
        role: "finance",
        createdAt: serverTimestamp()
      });
    }
    if (!existingNames.has("taker1")) {
      await addDoc(usersCol, {
        username: "taker1",
        password: "1111",
        role: "taker",
        createdAt: serverTimestamp()
      });
    }
  } catch (err) {
    console.error("Default user check error:", err);
  }
}
ensureDefaultUsersExist();

document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const uname = document.getElementById("login-username").value.trim().toLowerCase();
  const pass = document.getElementById("login-password").value.trim();
  const errEl = document.getElementById("login-error");
  const btn = document.getElementById("login-submit-btn");

  btn.disabled = true;
  btn.textContent = "Checking...";

  try {
    let matchedUser = null;

    // 1. Check Firestore users collection
    try {
      const snap = await getDocs(usersCol);
      snap.forEach((d) => {
        const data = d.data();
        if ((data.username || "").toLowerCase() === uname && String(data.password) === pass) {
          matchedUser = { id: d.id, ...data };
        }
      });
    } catch (dbErr) {
      console.warn("Firestore user query warning:", dbErr);
    }

    // 2. Built-in fallback for admin/1234 and taker1/1111 so you are never locked out
    if (!matchedUser && uname === "admin" && pass === "1234") {
      matchedUser = { username: "admin", role: "finance" };
    }
    if (!matchedUser && uname === "taker1" && pass === "1111") {
      matchedUser = { username: "taker1", role: "taker" };
    }

    if (matchedUser) {
      currentUser = {
        username: matchedUser.username,
        role: matchedUser.role,
        label: `${matchedUser.username} (${ROLE_LABELS[matchedUser.role] || matchedUser.role})`
      };
      errEl.classList.add("hidden");
      initAppUI();
    } else {
      errEl.textContent = "Invalid Username or Password.";
      errEl.classList.remove("hidden");
    }
  } catch (err) {
    errEl.textContent = `Login Error: ${err.message}`;
    errEl.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Login to System";
  }
});

document.getElementById("logout-btn").addEventListener("click", () => {
  stopCameraScanner();
  currentUser = null;
  transferCart = [];
  document.getElementById("app-screen").classList.add("hidden");
  document.getElementById("login-screen").classList.remove("hidden");
  document.getElementById("login-password").value = "";
});

function initAppUI() {
  document.getElementById("login-screen").classList.add("hidden");
  document.getElementById("app-screen").classList.remove("hidden");
  document.getElementById("role-badge").textContent = currentUser.label;
  setTodayInputs();

  const isFinance = currentUser.role === "finance";
  const isSalesman = currentUser.role === "salesman";
  const isTaker = currentUser.role === "taker";

  document.querySelectorAll(".finance-only").forEach((el) => {
    el.classList.toggle("hidden", !isFinance);
  });
  document.querySelectorAll(".finance-col").forEach((el) => {
    el.classList.toggle("hidden", !isFinance);
  });

  document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
  document.querySelectorAll(".tab-content").forEach((c) => c.classList.add("hidden"));

  if (isSalesman) {
    document.getElementById("main-nav-tabs").classList.add("hidden");
    document.querySelectorAll(".ho-only-excel").forEach((el) => el.classList.add("hidden"));
    document.getElementById("tab-sales").classList.remove("hidden");
  } else if (isTaker) {
    document.getElementById("main-nav-tabs").classList.add("hidden");
    document.getElementById("barcode-mode-header").classList.add("hidden");
    document.getElementById("barcode-print-view").classList.add("hidden");
    document.getElementById("tab-barcode").classList.remove("hidden");
    document.getElementById("barcode-count-view").classList.remove("hidden");
    setTimeout(() => document.getElementById("pda-scan-input").focus(), 150);
  } else {
    document.getElementById("main-nav-tabs").classList.remove("hidden");
    document.getElementById("barcode-mode-header").classList.remove("hidden");
    document.querySelectorAll(".ho-only-excel").forEach((el) => el.classList.remove("hidden"));
    const firstTab = document.querySelector('.tab-btn[data-tab="tab-purchase"]');
    firstTab.classList.add("active");
    document.getElementById("tab-purchase").classList.remove("hidden");
  }

  startRealtimeSync();
}

// Tabs Navigation
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    stopCameraScanner();
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-content").forEach((c) => c.classList.add("hidden"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab).classList.remove("hidden");
  });
});

// Live Character Counter for Item Code
document.getElementById("item-code").addEventListener("input", (e) => {
  const val = e.target.value;
  const counter = document.getElementById("code-counter");
  const soldMatch = allItems.find(
    (x) => (x.itemCode || "").toLowerCase() === val.toLowerCase() && x.status === "Sold"
  );
  if (soldMatch) {
    counter.textContent = `9 / 9 chars — ♻️ Sold Item Found (Will Re-Stock to HO Warehouse)`;
    counter.style.color = "#b45309";
  } else {
    counter.textContent = `${val.length} / 9 characters ${/\s/.test(val) ? "(No spaces allowed!)" : ""}`;
    counter.style.color = isValidItemCode(val) ? "#15803d" : "#b91c1c";
  }
});

// Real-time Firestore Listeners
function startRealtimeSync() {
  onSnapshot(
    query(inventoryCol, orderBy("createdAt", "desc")),
    (snapshot) => {
      document.getElementById("sync-status").textContent = "● Connected";
      document.getElementById("sync-status").style.color = "#4ade80";
      allItems = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderMasterTable();
      renderLocationStock();
      updateAllAvailableDatalist();
      updateSaleDatalist();
      renderBarcodeQueue();
      updateCountLocationOptions();
      renderReconciliation();
    },
    (error) => {
      console.error("Firestore Error:", error);
      document.getElementById("sync-status").textContent = "● Error";
      document.getElementById("sync-status").style.color = "#f87171";
    }
  );

  onSnapshot(query(transfersCol, orderBy("createdAt", "desc")), (snapshot) => {
    allTransfers = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderTransferHistory();
  });

  onSnapshot(query(salesCol, orderBy("createdAt", "desc")), (snapshot) => {
    allSales = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderSalesTable();
  });

  onSnapshot(query(usersCol, orderBy("createdAt", "asc")), (snapshot) => {
    allUsers = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderUsersTable();
  });
}

// ==========================================
// TAB 1: PURCHASE, RE-STOCK & FULL EDIT LOGIC
// ==========================================
function evaluateMotorcycleEntry(entry, existingList) {
  const errors = [];
  if (!isValidItemCode(entry.itemCode)) {
    errors.push(`Item Code "${entry.itemCode}" must be exactly 9 characters with no spaces.`);
  }
  if (!entry.engineNo || !entry.frameNo || !entry.color || !entry.model) {
    errors.push(`Missing required fields (Model, Engine No, Frame No, or Color) for Code "${entry.itemCode}".`);
  }
  if (entry.purchasePrice < 0 || Number.isNaN(entry.purchasePrice)) {
    errors.push(`Purchase Price cannot be negative for Code "${entry.itemCode}".`);
  }

  const availConflictCode = existingList.find(
    (x) => x.status === "Available" && (x.itemCode || "").toLowerCase() === entry.itemCode.toLowerCase()
  );
  const availConflictEngine = existingList.find(
    (x) => x.status === "Available" && (x.engineNo || "").toLowerCase() === entry.engineNo.toLowerCase()
  );
  const availConflictFrame = existingList.find(
    (x) => x.status === "Available" && (x.frameNo || "").toLowerCase() === entry.frameNo.toLowerCase()
  );

  if (availConflictCode) {
    errors.push(`Item Code "${entry.itemCode}" is already Available in ${availConflictCode.location}.`);
  }
  if (availConflictEngine) {
    errors.push(`Engine No "${entry.engineNo}" is already Available in ${availConflictEngine.location}.`);
  }
  if (availConflictFrame) {
    errors.push(`Frame No "${entry.frameNo}" is already Available in ${availConflictFrame.location}.`);
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const soldRecord = existingList.find(
    (x) =>
      x.status === "Sold" &&
      ((x.itemCode || "").toLowerCase() === entry.itemCode.toLowerCase() ||
        (x.engineNo || "").toLowerCase() === entry.engineNo.toLowerCase() ||
        (x.frameNo || "").toLowerCase() === entry.frameNo.toLowerCase())
  );

  if (soldRecord) {
    const sameUnit =
      (soldRecord.itemCode || "").toLowerCase() === entry.itemCode.toLowerCase() &&
      (soldRecord.engineNo || "").toLowerCase() === entry.engineNo.toLowerCase() &&
      (soldRecord.frameNo || "").toLowerCase() === entry.frameNo.toLowerCase();

    if (!sameUnit) {
      return {
        valid: false,
        errors: [
          `Partial match with Sold unit (${soldRecord.itemCode} / ${soldRecord.engineNo} / ${soldRecord.frameNo}). Item Code, Engine No, and Frame No must match its original record.`
        ]
      };
    }
    return { valid: true, mode: "RESTOCK", targetDoc: soldRecord };
  }

  return { valid: true, mode: "NEW" };
}

document.getElementById("purchase-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (currentUser.role !== "finance" && currentUser.role !== "warehouse") return;

  const isFinance = currentUser.role === "finance";
  const rawPrice = isFinance ? document.getElementById("purchase-price").value.trim() : "0";
  const parsedPrice = rawPrice === "" ? 0 : Number(rawPrice);

  const entry = {
    arrivalDate: formatDDMMYY(document.getElementById("arrival-date").value),
    itemCode: document.getElementById("item-code").value.trim(),
    group: document.getElementById("item-group").value.trim(),
    model: document.getElementById("item-model").value.trim(),
    engineNo: document.getElementById("engine-no").value.trim(),
    frameNo: document.getElementById("frame-no").value.trim(),
    color: document.getElementById("item-color").value.trim(),
    licenseNo: document.getElementById("license-no").value.trim(),
    township: document.getElementById("township").value.trim(),
    purchasePrice: parsedPrice,
    supplierNote: document.getElementById("supplier-note").value.trim(),
    location: "HO Warehouse",
    status: "Available",
    createdAt: serverTimestamp()
  };

  const check = evaluateMotorcycleEntry(entry, allItems);
  if (!check.valid) {
    showRejected(check.errors);
    return;
  }

  try {
    if (check.mode === "RESTOCK") {
      const prevCount = Number(check.targetDoc.restockCount || 0);
      const updatePayload = {
        arrivalDate: entry.arrivalDate,
        group: entry.group,
        model: entry.model,
        color: entry.color,
        licenseNo: entry.licenseNo || check.targetDoc.licenseNo || "",
        township: entry.township || check.targetDoc.township || "",
        supplierNote: entry.supplierNote || `Re-Stocked (${entry.arrivalDate})`,
        location: "HO Warehouse",
        status: "Available",
        restockCount: prevCount + 1
      };
      if (isFinance) updatePayload.purchasePrice = entry.purchasePrice;
      await updateDoc(doc(db, "motorcycles", check.targetDoc.id), updatePayload);
    } else {
      await addDoc(inventoryCol, { ...entry, restockCount: 0 });
    }

    document.getElementById("purchase-form").reset();
    document.getElementById("purchase-price").value = "0";
    setTodayInputs();
    document.getElementById("code-counter").textContent = "0 / 9 characters";
  } catch (err) {
    showRejected([`Database Save Error: ${err.message}`]);
  }
});

// OPEN EDIT MODAL (FINANCE ONLY)
window.openEditModal = (id) => {
  if (currentUser?.role !== "finance") return;
  const item = allItems.find((x) => x.id === id);
  if (!item) return;

  document.getElementById("edit-doc-id").value = item.id;
  document.getElementById("edit-date").value = formatDDMMYY(item.arrivalDate);
  document.getElementById("edit-item-code").value = item.itemCode || "";
  document.getElementById("edit-group").value = item.group || "";
  document.getElementById("edit-model").value = item.model || "";
  document.getElementById("edit-engine-no").value = item.engineNo || "";
  document.getElementById("edit-frame-no").value = item.frameNo || "";
  document.getElementById("edit-color").value = item.color || "";
  document.getElementById("edit-license-no").value = item.licenseNo || "";
  document.getElementById("edit-township").value = item.township || "";
  document.getElementById("edit-purchase-price").value = Number(item.purchasePrice || 0);
  document.getElementById("edit-supplier-note").value = item.supplierNote || "";

  document.getElementById("edit-modal").classList.remove("hidden");
};

function closeEditModal() {
  document.getElementById("edit-modal").classList.add("hidden");
}

document.getElementById("close-edit-modal").addEventListener("click", closeEditModal);
document.getElementById("cancel-edit-btn").addEventListener("click", closeEditModal);

document.getElementById("edit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (currentUser?.role !== "finance") return;

  const docId = document.getElementById("edit-doc-id").value;
  const updated = {
    arrivalDate: formatDDMMYY(document.getElementById("edit-date").value),
    itemCode: document.getElementById("edit-item-code").value.trim(),
    group: document.getElementById("edit-group").value.trim(),
    model: document.getElementById("edit-model").value.trim(),
    engineNo: document.getElementById("edit-engine-no").value.trim(),
    frameNo: document.getElementById("edit-frame-no").value.trim(),
    color: document.getElementById("edit-color").value.trim(),
    licenseNo: document.getElementById("edit-license-no").value.trim(),
    township: document.getElementById("edit-township").value.trim(),
    purchasePrice: Number(document.getElementById("edit-purchase-price").value) || 0,
    supplierNote: document.getElementById("edit-supplier-note").value.trim()
  };

  const errors = [];
  if (!isValidItemCode(updated.itemCode)) {
    errors.push(`Item Code "${updated.itemCode}" must be exactly 9 characters with no spaces.`);
  }
  if (!updated.group || !updated.model || !updated.engineNo || !updated.frameNo || !updated.color) {
    errors.push("Group, Model, Engine No, Frame No, and Color cannot be empty.");
  }
  if (updated.purchasePrice < 0 || Number.isNaN(updated.purchasePrice)) {
    errors.push("Purchase Price cannot be negative.");
  }

  const otherItems = allItems.filter((x) => x.id !== docId);
  if (otherItems.some((x) => (x.itemCode || "").toLowerCase() === updated.itemCode.toLowerCase())) {
    errors.push(`Edit Rejected: Another motorcycle already uses Item Code "${updated.itemCode}".`);
  }
  if (otherItems.some((x) => (x.engineNo || "").toLowerCase() === updated.engineNo.toLowerCase())) {
    errors.push(`Edit Rejected: Another motorcycle already uses Engine No "${updated.engineNo}".`);
  }
  if (otherItems.some((x) => (x.frameNo || "").toLowerCase() === updated.frameNo.toLowerCase())) {
    errors.push(`Edit Rejected: Another motorcycle already uses Frame No "${updated.frameNo}".`);
  }

  if (errors.length > 0) {
    showRejected(errors);
    return;
  }

  try {
    await updateDoc(doc(db, "motorcycles", docId), updated);
    closeEditModal();
  } catch (err) {
    showRejected([`Update Error: ${err.message}`]);
  }
});

function renderMasterTable() {
  const tbody = document.getElementById("master-tbody");
  const keyword = document.getElementById("search-master").value.toLowerCase().trim();
  const isFinance = currentUser?.role === "finance";

  const filtered = allItems.filter((item) => {
    if (!keyword) return true;
    return (
      (item.itemCode || "").toLowerCase().includes(keyword) ||
      (item.group || "").toLowerCase().includes(keyword) ||
      (item.model || "").toLowerCase().includes(keyword) ||
      (item.engineNo || "").toLowerCase().includes(keyword) ||
      (item.frameNo || "").toLowerCase().includes(keyword) ||
      (item.color || "").toLowerCase().includes(keyword) ||
      (item.licenseNo || "").toLowerCase().includes(keyword) ||
      (item.township || "").toLowerCase().includes(keyword) ||
      (item.supplierNote || "").toLowerCase().includes(keyword)
    );
  });

  document.getElementById("master-count").textContent = filtered.length;

  tbody.innerHTML = filtered
    .map((item, idx) => {
      const displayDate = formatDDMMYY(item.arrivalDate);
      const restockBadge =
        item.restockCount && item.restockCount > 0
          ? `<span class="restock-tag">Re-Stock x${item.restockCount}</span>`
          : "";
      const statusBadge =
        item.status === "Available"
          ? `<span class="status-avail">Available</span>`
          : `<span class="status-sold">Sold</span>`;

      return `
        <tr>
          <td>${idx + 1}</td>
          <td><b>${displayDate}</b></td>
          <td><code>${item.itemCode}</code>${restockBadge}</td>
          <td>${item.group}</td>
          <td>${item.model}</td>
          <td>${item.engineNo}</td>
          <td>${item.frameNo}</td>
          <td>${item.color}</td>
          <td>${item.licenseNo || "-"}</td>
          <td>${item.township || "-"}</td>
          ${isFinance ? `<td>${Number(item.purchasePrice || 0).toLocaleString()}</td>` : ""}
          <td>${item.supplierNote || "-"}</td>
          <td><span class="loc-pill">${item.location}</span></td>
          <td>${statusBadge}</td>
          ${
            isFinance
              ? `<td>
                  <button class="btn btn-edit" onclick="openEditModal('${item.id}')">✏️ Edit</button>
                  <button class="btn btn-danger" onclick="deleteItem('${item.id}', '${item.itemCode}')">Delete</button>
                </td>`
              : ""
          }
        </tr>
      `;
    })
    .join("");
}

window.deleteItem = async (id, code) => {
  if (!confirm(`Delete Item Code ${code}?`)) return;
  await deleteDoc(doc(db, "motorcycles", id));
};

document.getElementById("search-master").addEventListener("input", renderMasterTable);

// ==========================================
// TAB 2: LOCATION-WISE STOCK
// ==========================================
function renderLocationStock() {
  const available = allItems.filter((i) => i.status === "Available");
  const baseLocations = ["HO Warehouse", "Showroom", "U Myo Store"];
  const allLocNames = Array.from(new Set([...baseLocations, ...available.map((i) => i.location)]));

  const cardsContainer = document.getElementById("dynamic-stat-cards");
  cardsContainer.innerHTML =
    `<div class="stat-card">
      <span class="stat-label">Total Available Stock</span>
      <h2>${available.length}</h2>
    </div>` +
    allLocNames
      .map(
        (loc) => `
      <div class="stat-card">
        <span class="stat-label">${loc}</span>
        <h2>${available.filter((i) => i.location === loc).length}</h2>
      </div>`
      )
      .join("");

  const filterSelect = document.getElementById("filter-location");
  const currentFilter = filterSelect.value || "ALL";
  filterSelect.innerHTML =
    `<option value="ALL">All Locations (${available.length})</option>` +
    allLocNames
      .map(
        (loc) =>
          `<option value="${loc}">${loc} (${available.filter((i) => i.location === loc).length})</option>`
      )
      .join("");
  filterSelect.value = allLocNames.includes(currentFilter) || currentFilter === "ALL" ? currentFilter : "ALL";

  const list =
    filterSelect.value === "ALL" ? available : available.filter((i) => i.location === filterSelect.value);

  document.getElementById("stock-tbody").innerHTML = list
    .map(
      (item, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><span class="loc-pill">${item.location}</span></td>
        <td>${formatDDMMYY(item.arrivalDate)}</td>
        <td><code>${item.itemCode}</code></td>
        <td>${item.group}</td>
        <td>${item.model}</td>
        <td>${item.engineNo}</td>
        <td>${item.frameNo}</td>
        <td>${item.color}</td>
        <td>${item.licenseNo || "-"}</td>
        <td>${item.township || "-"}</td>
      </tr>
    `
    )
    .join("");
}

document.getElementById("filter-location").addEventListener("change", renderLocationStock);

// ==========================================
// TAB 3: ANY-TO-ANY STOCK TRANSFER
// ==========================================
function updateAllAvailableDatalist() {
  const available = allItems.filter((i) => i.status === "Available");
  document.getElementById("all-available-list").innerHTML = available
    .map((i) => `<option value="${i.itemCode}">[${i.location}] ${i.model} (${i.color}) | Eng: ${i.engineNo}</option>`)
    .join("");
}

document.getElementById("transfer-to-location").addEventListener("change", (e) => {
  const customGroup = document.getElementById("custom-location-group");
  if (e.target.value === "OTHER") {
    customGroup.classList.remove("hidden");
  } else {
    customGroup.classList.add("hidden");
  }
});

function getDestinationLocation() {
  const sel = document.getElementById("transfer-to-location").value;
  return sel === "OTHER" ? document.getElementById("custom-location-name").value.trim() : sel;
}

document.getElementById("transfer-code-input").addEventListener("input", (e) => {
  const code = e.target.value.trim();
  const preview = document.getElementById("transfer-item-preview");
  const match = allItems.find((i) => (i.itemCode || "").toLowerCase() === code.toLowerCase());

  if (!match) {
    preview.textContent = "Type/Scan any Available Item Code (press Enter or Add)";
    preview.style.color = "#64748b";
  } else if (match.status !== "Available") {
    preview.textContent = `❌ Cannot transfer: Item is already ${match.status}`;
    preview.style.color = "#b91c1c";
  } else {
    preview.textContent = `✅ Current Location: [${match.location}] — ${match.group} ${match.model} (${match.color})`;
    preview.style.color = "#15803d";
  }
});

function addCodeToTransferCart() {
  if (currentUser?.role === "salesman" || currentUser?.role === "taker") return;
  const codeInput = document.getElementById("transfer-code-input");
  const code = codeInput.value.trim();
  const toLoc = getDestinationLocation();

  if (!toLoc) {
    showRejected(["Please select or type a Destination Location first."]);
    return;
  }

  const targetItem = allItems.find(
    (i) => (i.itemCode || "").toLowerCase() === code.toLowerCase() && i.status === "Available"
  );

  if (!targetItem) {
    showRejected([`Item Code "${code}" is not Available in stock.`]);
    return;
  }

  if (targetItem.location.toLowerCase() === toLoc.toLowerCase()) {
    showRejected([`Item "${code}" is already in ${targetItem.location}. Choose a different destination.`]);
    return;
  }

  const hasPendingSale = allSales.some(
    (s) => (s.itemCode || "").toLowerCase() === code.toLowerCase() && s.approvalStatus === "Pending Approval"
  );
  if (hasPendingSale) {
    showRejected([`Safety Lock: Item "${code}" has a Pending Approval sale and cannot be transferred.`]);
    return;
  }

  if (transferCart.some((c) => c.id === targetItem.id)) {
    showRejected([`Item "${code}" is already in the Transfer List below.`]);
    return;
  }

  transferCart.push({
    id: targetItem.id,
    itemCode: targetItem.itemCode,
    group: targetItem.group,
    model: targetItem.model,
    color: targetItem.color,
    engineNo: targetItem.engineNo,
    frameNo: targetItem.frameNo,
    fromLocation: targetItem.location,
    toLocation: toLoc
  });

  codeInput.value = "";
  document.getElementById("transfer-item-preview").textContent = "Type/Scan any Available Item Code (press Enter or Add)";
  renderTransferCart();
}

document.getElementById("btn-add-transfer-cart").addEventListener("click", addCodeToTransferCart);
document.getElementById("transfer-code-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addCodeToTransferCart();
  }
});

function renderTransferCart() {
  const box = document.getElementById("transfer-cart-box");
  const tbody = document.getElementById("transfer-cart-tbody");
  document.getElementById("cart-count").textContent = transferCart.length;

  if (transferCart.length === 0) {
    box.classList.add("hidden");
    return;
  }

  box.classList.remove("hidden");
  tbody.innerHTML = transferCart
    .map(
      (c, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><code>${c.itemCode}</code></td>
        <td>${c.model}</td>
        <td>${c.color}</td>
        <td>${c.engineNo}</td>
        <td><span class="loc-pill">${c.fromLocation}</span></td>
        <td><span class="status-avail">→ ${c.toLocation}</span></td>
        <td><button type="button" class="btn btn-danger" onclick="removeFromCart(${idx})">✕</button></td>
      </tr>
    `
    )
    .join("");
}

window.removeFromCart = (idx) => {
  transferCart.splice(idx, 1);
  renderTransferCart();
};

document.getElementById("btn-clear-cart").addEventListener("click", () => {
  transferCart = [];
  renderTransferCart();
});

document.getElementById("btn-confirm-all-transfers").addEventListener("click", async () => {
  if (transferCart.length === 0 || currentUser?.role === "salesman" || currentUser?.role === "taker") return;

  const tDate = formatDDMMYY(document.getElementById("transfer-date").value);
  const note = document.getElementById("transfer-note").value.trim();

  try {
    for (const item of transferCart) {
      await updateDoc(doc(db, "motorcycles", item.id), {
        location: item.toLocation
      });

      await addDoc(transfersCol, {
        transferDate: tDate,
        itemCode: item.itemCode,
        group: item.group,
        model: item.model,
        color: item.color,
        engineNo: item.engineNo,
        frameNo: item.frameNo,
        fromLocation: item.fromLocation,
        toLocation: item.toLocation,
        note: note,
        transferredBy: currentUser.username,
        createdAt: serverTimestamp()
      });
    }

    alert(`✅ Successfully transferred ${transferCart.length} motorcycle(s)!`);
    transferCart = [];
    renderTransferCart();
    document.getElementById("transfer-note").value = "";
  } catch (err) {
    showRejected([`Batch Transfer Error: ${err.message}`]);
  }
});

function renderTransferHistory() {
  const tbody = document.getElementById("transfer-tbody");
  const kw = document.getElementById("search-transfer").value.toLowerCase().trim();

  const filtered = allTransfers.filter((t) => {
    if (!kw) return true;
    return (
      (t.itemCode || "").toLowerCase().includes(kw) ||
      (t.model || "").toLowerCase().includes(kw) ||
      (t.engineNo || "").toLowerCase().includes(kw) ||
      (t.frameNo || "").toLowerCase().includes(kw) ||
      (t.fromLocation || "").toLowerCase().includes(kw) ||
      (t.toLocation || "").toLowerCase().includes(kw)
    );
  });

  document.getElementById("transfer-count").textContent = filtered.length;

  tbody.innerHTML = filtered
    .map(
      (t, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><b>${formatDDMMYY(t.transferDate)}</b></td>
        <td><code>${t.itemCode}</code></td>
        <td>${t.group}</td>
        <td>${t.model}</td>
        <td>${t.color}</td>
        <td>${t.engineNo}</td>
        <td>${t.frameNo}</td>
        <td>${t.fromLocation}</td>
        <td><span class="loc-pill">${t.toLocation}</span></td>
        <td>${t.note || "-"}</td>
        <td>${t.transferredBy || "-"}</td>
      </tr>
    `
    )
    .join("");
}

document.getElementById("search-transfer").addEventListener("input", renderTransferHistory);

// ==========================================
// TAB 4: SALES & FINANCE APPROVAL WORKFLOW
// ==========================================
function updateSaleDatalist() {
  const available = allItems.filter((i) => i.status === "Available");
  document.getElementById("sale-available-list").innerHTML = available
    .map((i) => `<option value="${i.itemCode}">[${i.location}] ${i.model} (${i.color}) | Eng: ${i.engineNo}</option>`)
    .join("");
}

document.getElementById("sale-code-input").addEventListener("input", (e) => {
  const code = e.target.value.trim();
  const preview = document.getElementById("sale-item-preview");
  const match = allItems.find((i) => (i.itemCode || "").toLowerCase() === code.toLowerCase());

  if (!match) {
    preview.textContent = "Select an Available Item Code";
    preview.style.color = "#64748b";
  } else if (match.status !== "Available") {
    preview.textContent = `❌ Item is already ${match.status}`;
    preview.style.color = "#b91c1c";
  } else {
    const approvalNote =
      match.location === "HO Warehouse"
        ? "Instant Sale (HO Warehouse)"
        : "Requires Finance Approval (Showroom/Branch)";
    preview.textContent = `✅ [${match.location}] ${match.model} (${match.color}) — ${approvalNote}`;
    preview.style.color = "#15803d";
  }
});

document.getElementById("sale-form").addEventListener("submit", async (e) => {
  e.preventDefault();

  const code = document.getElementById("sale-code-input").value.trim();
  const sDate = formatDDMMYY(document.getElementById("sale-date").value);
  const customer = document.getElementById("sale-customer").value.trim();
  const phone = document.getElementById("sale-phone").value.trim();
  const paymentType = document.getElementById("sale-payment-type").value;
  const salePrice = Number(document.getElementById("sale-price").value) || 0;
  const commission = Number(document.getElementById("sale-commission").value) || 0;
  const note = document.getElementById("sale-note").value.trim();

  const targetItem = allItems.find(
    (i) => (i.itemCode || "").toLowerCase() === code.toLowerCase() && i.status === "Available"
  );

  if (!targetItem) {
    showRejected([`Item Code "${code}" is not available for sale.`]);
    return;
  }

  const existingPending = allSales.find(
    (s) => (s.itemCode || "").toLowerCase() === code.toLowerCase() && s.approvalStatus === "Pending Approval"
  );
  if (existingPending) {
    showRejected([`Item Code "${code}" already has a Pending Approval sale awaiting Finance review.`]);
    return;
  }

  const isInstantApprove = targetItem.location === "HO Warehouse";
  const approvalStatus = isInstantApprove ? "Approved" : "Pending Approval";
  const netSale = salePrice - commission;

  try {
    await addDoc(salesCol, {
      saleDate: sDate,
      motorcycleId: targetItem.id,
      itemCode: targetItem.itemCode,
      group: targetItem.group,
      model: targetItem.model,
      color: targetItem.color,
      engineNo: targetItem.engineNo,
      frameNo: targetItem.frameNo,
      location: targetItem.location,
      customerName: customer,
      customerPhone: phone,
      paymentType: paymentType,
      salePrice: salePrice,
      commission: commission,
      netSale: netSale,
      note: note,
      approvalStatus: approvalStatus,
      submittedBy: currentUser.username,
      approvedBy: isInstantApprove ? currentUser.username : "",
      createdAt: serverTimestamp()
    });

    if (isInstantApprove) {
      await updateDoc(doc(db, "motorcycles", targetItem.id), {
        status: "Sold"
      });
    }

    document.getElementById("sale-form").reset();
    document.getElementById("sale-price").value = "0";
    document.getElementById("sale-commission").value = "0";
    document.getElementById("sale-item-preview").textContent = "Select an Available Item Code";
    setTodayInputs();
  } catch (err) {
    showRejected([`Sale Entry Error: ${err.message}`]);
  }
});

window.approveSale = async (saleId, motoId, code) => {
  if (currentUser.role !== "finance") return;
  if (!confirm(`Approve sale for Item Code ${code} and deduct from stock?`)) return;

  try {
    await updateDoc(doc(db, "sales", saleId), {
      approvalStatus: "Approved",
      approvedBy: currentUser.username
    });
    if (motoId) {
      await updateDoc(doc(db, "motorcycles", motoId), {
        status: "Sold"
      });
    }
  } catch (err) {
    showRejected([`Approval Error: ${err.message}`]);
  }
};

window.rejectSale = async (saleId, code) => {
  if (currentUser.role !== "finance") return;
  if (!confirm(`Reject sale for Item Code ${code}? Stock will remain Available.`)) return;

  try {
    await updateDoc(doc(db, "sales", saleId), {
      approvalStatus: "Rejected",
      approvedBy: currentUser.username
    });
  } catch (err) {
    showRejected([`Reject Error: ${err.message}`]);
  }
};

function renderSalesTable() {
  const tbody = document.getElementById("sales-tbody");
  const statusFilter = document.getElementById("filter-sale-status").value;
  const kw = document.getElementById("search-sales").value.toLowerCase().trim();
  const isFinance = currentUser?.role === "finance";

  const pendingCount = allSales.filter((s) => s.approvalStatus === "Pending Approval").length;
  const badge = document.getElementById("pending-badge");
  badge.textContent = pendingCount;
  badge.classList.toggle("hidden", pendingCount === 0);

  const filtered = allSales.filter((s) => {
    if (statusFilter !== "ALL" && s.approvalStatus !== statusFilter) return false;
    if (!kw) return true;
    return (
      (s.itemCode || "").toLowerCase().includes(kw) ||
      (s.model || "").toLowerCase().includes(kw) ||
      (s.customerName || "").toLowerCase().includes(kw) ||
      (s.location || "").toLowerCase().includes(kw) ||
      (s.paymentType || "").toLowerCase().includes(kw) ||
      (s.engineNo || "").toLowerCase().includes(kw)
    );
  });

  document.getElementById("sales-count").textContent = filtered.length;

  tbody.innerHTML = filtered
    .map((s, idx) => {
      let badgeHtml = `<span class="status-pending">Pending Approval</span>`;
      if (s.approvalStatus === "Approved") badgeHtml = `<span class="status-avail">Approved (Sold)</span>`;
      if (s.approvalStatus === "Rejected") badgeHtml = `<span class="status-sold">Rejected</span>`;

      let actionHtml = "-";
      if (s.approvalStatus === "Pending Approval") {
        if (isFinance) {
          actionHtml = `
            <button class="btn btn-approve" onclick="approveSale('${s.id}', '${s.motorcycleId}', '${s.itemCode}')">✅ Approve</button>
            <button class="btn btn-danger" onclick="rejectSale('${s.id}', '${s.itemCode}')">✕ Reject</button>
          `;
        } else {
          actionHtml = `<small class="muted">Awaiting Finance</small>`;
        }
      } else {
        actionHtml = `<small class="muted">${s.approvedBy || "Done"}</small>`;
      }

      return `
        <tr>
          <td>${idx + 1}</td>
          <td><b>${formatDDMMYY(s.saleDate)}</b></td>
          <td><code>${s.itemCode}</code></td>
          <td>${s.model}</td>
          <td>${s.color}</td>
          <td>${s.engineNo}</td>
          <td><span class="loc-pill">${s.location}</span></td>
          <td>${s.customerName} ${s.customerPhone ? `(${s.customerPhone})` : ""}</td>
          <td><b>${s.paymentType}</b></td>
          <td>${Number(s.salePrice || 0).toLocaleString()}</td>
          <td>${Number(s.commission || 0).toLocaleString()}</td>
          <td><b>${Number(s.netSale || 0).toLocaleString()}</b></td>
          <td>${badgeHtml}</td>
          <td>${actionHtml}</td>
        </tr>
      `;
    })
    .join("");
}

document.getElementById("filter-sale-status").addEventListener("change", renderSalesTable);
document.getElementById("search-sales").addEventListener("input", renderSalesTable);

// ==========================================
// TAB 5: BARCODE PRINT & STOCK COUNT
// ==========================================
document.getElementById("btn-mode-print").addEventListener("click", () => {
  stopCameraScanner();
  document.getElementById("barcode-print-view").classList.remove("hidden");
  document.getElementById("barcode-count-view").classList.add("hidden");
  document.getElementById("btn-mode-print").className = "btn btn-primary";
  document.getElementById("btn-mode-count").className = "btn btn-secondary";
});

document.getElementById("btn-mode-count").addEventListener("click", () => {
  document.getElementById("barcode-print-view").classList.add("hidden");
  document.getElementById("barcode-count-view").classList.remove("hidden");
  document.getElementById("btn-mode-print").className = "btn btn-secondary";
  document.getElementById("btn-mode-count").className = "btn btn-primary";
  document.getElementById("pda-scan-input").focus();
});

const bcSearchInput = document.getElementById("bc-item-search-input");
const bcDropdown = document.getElementById("bc-item-dropdown");

function renderBarcodePickerDropdown(keyword = "") {
  const kw = keyword.toLowerCase().trim();
  const available = allItems.filter((i) => i.status === "Available");
  const matches = available.filter((i) => {
    if (!kw) return true;
    return (
      (i.itemCode || "").toLowerCase().includes(kw) ||
      (i.model || "").toLowerCase().includes(kw) ||
      (i.group || "").toLowerCase().includes(kw) ||
      (i.engineNo || "").toLowerCase().includes(kw) ||
      (i.frameNo || "").toLowerCase().includes(kw) ||
      (i.color || "").toLowerCase().includes(kw)
    );
  });

  if (matches.length === 0) {
    bcDropdown.innerHTML = `<div class="bc-dropdown-item"><span class="muted">No matching available motorcycles found</span></div>`;
  } else {
    bcDropdown.innerHTML = matches
      .slice(0, 40)
      .map(
        (item) => `
        <div class="bc-dropdown-item" data-id="${item.id}">
          <div>
            <code><b>${item.itemCode}</b></code> — <b>${item.model}</b> (${item.color})
            <br /><small class="muted">Eng: ${item.engineNo} | Frm: ${item.frameNo}</small>
          </div>
          <span class="loc-pill">${item.location}</span>
        </div>
      `
      )
      .join("");
  }

  bcDropdown.classList.remove("hidden");

  bcDropdown.querySelectorAll(".bc-dropdown-item[data-id]").forEach((row) => {
    row.addEventListener("click", () => {
      addItemToBarcodeQueue(row.dataset.id);
      bcSearchInput.value = "";
      bcDropdown.classList.add("hidden");
    });
  });
}

bcSearchInput.addEventListener("focus", () => renderBarcodePickerDropdown(bcSearchInput.value));
bcSearchInput.addEventListener("input", () => renderBarcodePickerDropdown(bcSearchInput.value));

document.addEventListener("click", (e) => {
  if (!e.target.closest(".bc-picker-wrap")) {
    bcDropdown.classList.add("hidden");
  }
});

function addItemToBarcodeQueue(itemId) {
  const existing = barcodePrintQueue.find((q) => q.itemId === itemId);
  if (existing) {
    existing.qty += 1;
  } else {
    barcodePrintQueue.push({ itemId, qty: 1 });
  }
  renderBarcodeQueue();
}

function getSelectedLabelOptions() {
  return {
    showCode: document.getElementById("chk-bc-code").checked,
    showName: document.getElementById("chk-bc-name").checked,
    showEngine: document.getElementById("chk-bc-engine").checked,
    showFrame: document.getElementById("chk-bc-frame").checked,
    showGroup: document.getElementById("chk-bc-group").checked,
    showColor: document.getElementById("chk-bc-color").checked,
    showLicense: document.getElementById("chk-bc-license").checked,
    showTownship: document.getElementById("chk-bc-township").checked
  };
}

function buildStickerInnerHtml(item, opts, svgId) {
  const lines = [];
  if (opts.showName) {
    const grp = opts.showGroup && item.group ? `${item.group} ` : "";
    const clr = opts.showColor && item.color ? ` (${item.color})` : "";
    lines.push(`<div class="sticker-model">${grp}${item.model}${clr}</div>`);
  } else if (opts.showGroup || opts.showColor) {
    const extra = [opts.showGroup ? item.group : "", opts.showColor ? item.color : ""].filter(Boolean).join(" | ");
    if (extra) lines.push(`<div class="sticker-model">${extra}</div>`);
  }

  lines.push(`<svg id="${svgId}"></svg>`);

  const metaParts = [];
  if (opts.showEngine && item.engineNo) metaParts.push(`E: ${item.engineNo}`);
  if (opts.showFrame && item.frameNo) metaParts.push(`F: ${item.frameNo}`);
  if (metaParts.length > 0) {
    lines.push(`<div class="sticker-meta">${metaParts.join(" | ")}</div>`);
  }

  const extraMeta = [];
  if (opts.showLicense && item.licenseNo) extraMeta.push(`Lic: ${item.licenseNo}`);
  if (opts.showTownship && item.township) extraMeta.push(`Tsp: ${item.township}`);
  if (extraMeta.length > 0) {
    lines.push(`<div class="sticker-meta">${extraMeta.join(" | ")}</div>`);
  }

  return lines.join("");
}

function renderBarcodeQueue() {
  barcodePrintQueue = barcodePrintQueue.filter((q) => allItems.some((i) => i.id === q.itemId));

  const totalItems = barcodePrintQueue.length;
  const totalLabels = barcodePrintQueue.reduce((sum, q) => sum + Number(q.qty || 1), 0);

  document.getElementById("bc-queue-stats").textContent = `Total Items: ${totalItems} | Total Labels: ${totalLabels}`;

  const emptyEl = document.getElementById("bc-queue-empty");
  const gridEl = document.getElementById("bc-queue-preview-grid");

  if (totalItems === 0) {
    emptyEl.classList.remove("hidden");
    gridEl.classList.add("hidden");
    gridEl.innerHTML = "";
    return;
  }

  emptyEl.classList.add("hidden");
  gridEl.classList.remove("hidden");

  const opts = getSelectedLabelOptions();

  gridEl.innerHTML = barcodePrintQueue
    .map((q, idx) => {
      const item = allItems.find((i) => i.id === q.itemId);
      const stickerHtml = buildStickerInnerHtml(item, opts, `preview-bc-${idx}`);
      return `
        <div class="bc-preview-card">
          ${stickerHtml}
          <div class="bc-card-controls">
            <label style="display:inline-flex; align-items:center; gap:4px; margin:0;">
              Qty: <input type="number" class="bc-qty-input" min="1" max="100" value="${q.qty}" data-idx="${idx}" />
            </label>
            <button type="button" class="btn btn-danger" onclick="removeBarcodeQueueItem(${idx})">✕</button>
          </div>
        </div>
      `;
    })
    .join("");

  barcodePrintQueue.forEach((q, idx) => {
    const item = allItems.find((i) => i.id === q.itemId);
    if (!item) return;
    JsBarcode(`#preview-bc-${idx}`, item.itemCode, {
      format: "CODE128",
      width: 1.5,
      height: 34,
      displayValue: opts.showCode,
      fontSize: 12,
      margin: 2
    });
  });

  gridEl.querySelectorAll(".bc-qty-input").forEach((inp) => {
    inp.addEventListener("change", (e) => {
      const idx = Number(e.target.dataset.idx);
      const val = Math.max(1, Number(e.target.value) || 1);
      barcodePrintQueue[idx].qty = val;
      renderBarcodeQueue();
    });
  });
}

window.removeBarcodeQueueItem = (idx) => {
  barcodePrintQueue.splice(idx, 1);
  renderBarcodeQueue();
};

[
  "chk-bc-code",
  "chk-bc-name",
  "chk-bc-engine",
  "chk-bc-frame",
  "chk-bc-group",
  "chk-bc-color",
  "chk-bc-license",
  "chk-bc-township"
].forEach((chkId) => {
  document.getElementById(chkId).addEventListener("change", renderBarcodeQueue);
});

document.getElementById("btn-clear-bc-queue").addEventListener("click", () => {
  barcodePrintQueue = [];
  renderBarcodeQueue();
});

document.getElementById("btn-print-bc-queue").addEventListener("click", () => {
  if (barcodePrintQueue.length === 0) {
    showRejected(["Print Layout Queue is empty. Please select items from the search box above first."]);
    return;
  }

  const layoutMode = document.getElementById("bc-layout-mode").value;
  const opts = getSelectedLabelOptions();
  const sheet = document.getElementById("print-sheet-area");
  sheet.className = `print-only ${layoutMode === "THERMAL" ? "thermal-single" : "a4-grid"}`;

  const expandedLabels = [];
  barcodePrintQueue.forEach((q) => {
    const item = allItems.find((i) => i.id === q.itemId);
    if (!item) return;
    for (let c = 0; c < Number(q.qty || 1); c++) {
      expandedLabels.push(item);
    }
  });

  sheet.innerHTML = expandedLabels
    .map(
      (item, idx) => `
      <div class="barcode-sticker">
        ${buildStickerInnerHtml(item, opts, `print-bc-svg-${idx}`)}
      </div>
    `
    )
    .join("");

  expandedLabels.forEach((item, idx) => {
    JsBarcode(`#print-bc-svg-${idx}`, item.itemCode, {
      format: "CODE128",
      width: 1.6,
      height: 36,
      displayValue: opts.showCode,
      fontSize: 12,
      margin: 2
    });
  });

  setTimeout(() => {
    window.print();
  }, 200);
});

// ==========================================
// B. PDA & PHONE CAMERA STOCK COUNT
// ==========================================
function updateCountLocationOptions() {
  const available = allItems.filter((i) => i.status === "Available");
  const baseLocations = ["HO Warehouse", "Showroom", "U Myo Store"];
  const allLocNames = Array.from(new Set([...baseLocations, ...available.map((i) => i.location)]));

  const sel = document.getElementById("count-target-location");
  const cur = sel.value || "HO Warehouse";
  sel.innerHTML = allLocNames.map((l) => `<option value="${l}">${l}</option>`).join("");
  sel.value = allLocNames.includes(cur) ? cur : "HO Warehouse";
}

function playScanBeep(isOk) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(isOk ? 880 : 240, ctx.currentTime);
    osc.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (isOk ? 0.1 : 0.25));
  } catch (_) {}
}

function handleBarcodeScanned(rawValue) {
  const code = String(rawValue || "").trim();
  if (!code) return;

  const feedback = document.getElementById("scan-feedback");
  const targetLoc = document.getElementById("count-target-location").value;

  const matchedBike = allItems.find(
    (i) =>
      (i.itemCode || "").toLowerCase() === code.toLowerCase() ||
      (i.engineNo || "").toLowerCase() === code.toLowerCase() ||
      (i.frameNo || "").toLowerCase() === code.toLowerCase()
  );

  const normalizedKey = matchedBike ? matchedBike.itemCode.toUpperCase() : code.toUpperCase();

  if (scannedCodes.has(normalizedKey)) {
    feedback.textContent = `ℹ️ Already scanned: ${normalizedKey}`;
    feedback.style.color = "#0284c7";
    playScanBeep(true);
    return;
  }

  scannedCodes.add(normalizedKey);

  if (!matchedBike) {
    feedback.textContent = `❌ Unknown Barcode: "${code}" is not found in system!`;
    feedback.style.color = "#b91c1c";
    playScanBeep(false);
  } else if (matchedBike.status !== "Available") {
    feedback.textContent = `❌ Sold Item Scanned: ${matchedBike.itemCode} (${matchedBike.model}) is marked SOLD!`;
    feedback.style.color = "#b91c1c";
    playScanBeep(false);
  } else if (matchedBike.location !== targetLoc) {
    feedback.textContent = `🔄 Wrong Location: ${matchedBike.itemCode} belongs to [${matchedBike.location}], not [${targetLoc}]!`;
    feedback.style.color = "#b45309";
    playScanBeep(false);
  } else {
    feedback.textContent = `✅ Matched: ${matchedBike.itemCode} — ${matchedBike.model} (${matchedBike.color})`;
    feedback.style.color = "#15803d";
    playScanBeep(true);
  }

  renderReconciliation();
}

document.getElementById("pda-scan-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    handleBarcodeScanned(e.target.value);
    e.target.value = "";
  }
});

document.getElementById("btn-manual-scan-add").addEventListener("click", () => {
  const inp = document.getElementById("pda-scan-input");
  handleBarcodeScanned(inp.value);
  inp.value = "";
  inp.focus();
});

document.getElementById("count-target-location").addEventListener("change", renderReconciliation);
document.getElementById("filter-reconcile-status").addEventListener("change", renderReconciliation);

document.getElementById("btn-reset-count").addEventListener("click", () => {
  if (!confirm("Reset current scanned count list?")) return;
  scannedCodes.clear();
  document.getElementById("scan-feedback").textContent = "Count reset. Ready to scan.";
  document.getElementById("scan-feedback").style.color = "#64748b";
  renderReconciliation();
});

document.getElementById("btn-toggle-cam").addEventListener("click", () => {
  const box = document.getElementById("camera-reader-box");
  if (!box.classList.contains("hidden")) {
    stopCameraScanner();
    return;
  }
  box.classList.remove("hidden");
  html5QrScanner = new Html5Qrcode("qr-reader");
  html5QrScanner
    .start(
      { facingMode: "environment" },
      { fps: 10, qrbox: { width: 260, height: 120 } },
      (decodedText) => {
        handleBarcodeScanned(decodedText);
      },
      () => {}
    )
    .catch((err) => {
      alert("Camera error: " + err);
      box.classList.add("hidden");
    });
});

function stopCameraScanner() {
  const box = document.getElementById("camera-reader-box");
  if (html5QrScanner) {
    html5QrScanner
      .stop()
      .then(() => {
        html5QrScanner.clear();
        html5QrScanner = null;
      })
      .catch(() => {});
  }
  if (box) box.classList.add("hidden");
}

document.getElementById("btn-stop-cam").addEventListener("click", stopCameraScanner);

function buildReconciliationRows() {
  const targetLoc = document.getElementById("count-target-location").value;
  const expectedBikes = allItems.filter((i) => i.status === "Available" && i.location === targetLoc);
  const rows = [];
  const accountedCodes = new Set();

  expectedBikes.forEach((bike) => {
    const key = bike.itemCode.toUpperCase();
    accountedCodes.add(key);
    const isFound = scannedCodes.has(key);
    rows.push({
      status: isFound ? "Matched" : "Missing",
      code: bike.itemCode,
      model: bike.model,
      color: bike.color,
      engineNo: bike.engineNo,
      frameNo: bike.frameNo,
      sysLocation: bike.location
    });
  });

  scannedCodes.forEach((sCode) => {
    if (accountedCodes.has(sCode)) return;
    const foundAnywhere = allItems.find((i) => (i.itemCode || "").toUpperCase() === sCode);
    if (foundAnywhere && foundAnywhere.status === "Available") {
      rows.push({
        status: "Wrong Location",
        code: foundAnywhere.itemCode,
        model: foundAnywhere.model,
        color: foundAnywhere.color,
        engineNo: foundAnywhere.engineNo,
        frameNo: foundAnywhere.frameNo,
        sysLocation: foundAnywhere.location
      });
    } else if (foundAnywhere && foundAnywhere.status === "Sold") {
      rows.push({
        status: "Unknown / Sold",
        code: foundAnywhere.itemCode,
        model: foundAnywhere.model,
        color: foundAnywhere.color,
        engineNo: foundAnywhere.engineNo,
        frameNo: foundAnywhere.frameNo,
        sysLocation: "SOLD (Already Sold)"
      });
    } else {
      rows.push({
        status: "Unknown / Sold",
        code: sCode,
        model: "-",
        color: "-",
        engineNo: "-",
        frameNo: "-",
        sysLocation: "NOT IN SYSTEM"
      });
    }
  });

  return { targetLoc, expectedCount: expectedBikes.length, rows };
}

function renderReconciliation() {
  const { targetLoc, expectedCount, rows } = buildReconciliationRows();
  document.getElementById("lbl-count-loc").textContent = targetLoc;
  document.getElementById("cnt-expected").textContent = expectedCount;

  const matchedCnt = rows.filter((r) => r.status === "Matched").length;
  const missingCnt = rows.filter((r) => r.status === "Missing").length;
  const discCnt = rows.filter((r) => r.status === "Wrong Location" || r.status === "Unknown / Sold").length;

  document.getElementById("cnt-matched").textContent = matchedCnt;
  document.getElementById("cnt-missing").textContent = missingCnt;
  document.getElementById("cnt-discrepancy").textContent = discCnt;

  const filter = document.getElementById("filter-reconcile-status").value;
  const displayRows = filter === "ALL" ? rows : rows.filter((r) => r.status === filter);

  document.getElementById("reconcile-tbody").innerHTML = displayRows
    .map((r, idx) => {
      let badge = `<span class="status-avail">✅ Matched</span>`;
      if (r.status === "Missing") badge = `<span class="status-pending">⚠️ Missing</span>`;
      if (r.status === "Wrong Location") badge = `<span class="loc-pill">🔄 Wrong Location</span>`;
      if (r.status === "Unknown / Sold") badge = `<span class="status-sold">❌ Unknown / Sold</span>`;

      return `
        <tr>
          <td>${idx + 1}</td>
          <td>${badge}</td>
          <td><code><b>${r.code}</b></code></td>
          <td>${r.model}</td>
          <td>${r.color}</td>
          <td>${r.engineNo}</td>
          <td>${r.frameNo}</td>
          <td>${r.sysLocation}</td>
        </tr>
      `;
    })
    .join("");
}

document.getElementById("btn-export-count").addEventListener("click", () => {
  const { targetLoc, rows } = buildReconciliationRows();
  const exportData = rows.map((r, i) => ({
    No: i + 1,
    "Counted Location": targetLoc,
    "Check Status": r.status,
    "Item Code": r.code,
    "Model": r.model,
    "Color": r.color,
    "Engine No": r.engineNo,
    "Frame No": r.frameNo,
    "System Location": r.sysLocation
  }));

  const ws = XLSX.utils.json_to_sheet(exportData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Stock_Count_Result");
  XLSX.writeFile(wb, `ATK_StockCount_${targetLoc.replace(/\s+/g, "_")}_${formatDDMMYY().replace(/\//g, "-")}.xlsx`);
});

// ==========================================
// TAB 6: USER MANAGEMENT (FINANCE ONLY)
// ==========================================
document.getElementById("user-manage-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (currentUser?.role !== "finance") return;

  const editId = document.getElementById("um-edit-id").value;
  const username = document.getElementById("um-username").value.trim();
  const password = document.getElementById("um-password").value.trim();
  const role = document.getElementById("um-role").value;

  if (!username || !password) {
    showRejected(["Username and Password are required."]);
    return;
  }

  const duplicate = allUsers.find(
    (u) => u.id !== editId && (u.username || "").toLowerCase() === username.toLowerCase()
  );
  if (duplicate) {
    showRejected([`Username "${username}" already exists. Choose a different username.`]);
    return;
  }

  try {
    if (editId) {
      await updateDoc(doc(db, "users", editId), {
        username,
        password,
        role
      });
    } else {
      await addDoc(usersCol, {
        username,
        password,
        role,
        createdAt: serverTimestamp()
      });
    }
    resetUserForm();
  } catch (err) {
    showRejected([`User Save Error: ${err.message}`]);
  }
});

function resetUserForm() {
  document.getElementById("user-manage-form").reset();
  document.getElementById("um-edit-id").value = "";
  document.getElementById("user-form-title").textContent = "အသုံးပြုသူ အကောင့်အသစ် ထည့်သွင်းရန် (Add New User)";
  document.getElementById("btn-save-user").textContent = "Save User";
  document.getElementById("btn-cancel-user-edit").classList.add("hidden");
}

document.getElementById("btn-cancel-user-edit").addEventListener("click", resetUserForm);

window.editUserAccount = (id) => {
  if (currentUser?.role !== "finance") return;
  const u = allUsers.find((x) => x.id === id);
  if (!u) return;

  document.getElementById("um-edit-id").value = u.id;
  document.getElementById("um-username").value = u.username;
  document.getElementById("um-password").value = u.password;
  document.getElementById("um-role").value = u.role;
  document.getElementById("user-form-title").textContent = `Edit User: ${u.username}`;
  document.getElementById("btn-save-user").textContent = "Update User";
  document.getElementById("btn-cancel-user-edit").classList.remove("hidden");
  document.getElementById("um-username").focus();
};

window.deleteUserAccount = async (id, uname) => {
  if (currentUser?.role !== "finance") return;
  if (allUsers.length <= 1) {
    showRejected(["Cannot delete the last remaining user account."]);
    return;
  }
  if (!confirm(`Delete user account "${uname}"?`)) return;
  await deleteDoc(doc(db, "users", id));
};

function renderUsersTable() {
  const tbody = document.getElementById("user-list-tbody");
  if (!tbody) return;

  tbody.innerHTML = allUsers
    .map((u, idx) => {
      let pillClass = "role-pill-finance";
      if (u.role === "warehouse") pillClass = "role-pill-warehouse";
      if (u.role === "salesman") pillClass = "role-pill-salesman";
      if (u.role === "taker") pillClass = "role-pill-taker";

      return `
        <tr>
          <td>${idx + 1}</td>
          <td><b>${u.username}</b></td>
          <td>${u.password}</td>
          <td><span class="${pillClass}">${ROLE_LABELS[u.role] || u.role}</span></td>
          <td>
            <button type="button" class="btn btn-edit" onclick="editUserAccount('${u.id}')">Edit</button>
            <button type="button" class="btn btn-danger" onclick="deleteUserAccount('${u.id}', '${u.username}')">Delete</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

// ==========================================
// UNIVERSAL EXCEL IMPORT / EXPORT TOOLS
// ==========================================
document.getElementById("btn-download-template").addEventListener("click", () => {
  const isFinance = currentUser?.role === "finance";
  const sampleRow = {
    "Date": formatDDMMYY(),
    "Item Code": "ATK-26001",
    "Group": "Honda",
    "Model": "Wave 110i",
    "Engine No": "ENG1234567",
    "Frame No": "FRM7654321",
    "Color": "Red/Black",
    "License No": "56W/12345",
    "Township": "Bago"
  };
  if (isFinance) sampleRow["Purchase Price"] = 0;
  sampleRow["Supplier Note"] = "Sample Entry or Branch Return";

  const ws = XLSX.utils.json_to_sheet([sampleRow]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Purchase_Template");
  XLSX.writeFile(wb, "ATK_Purchase_Restock_Template.xlsx");
});

document.getElementById("excel-import-input").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const isFinance = currentUser?.role === "finance";
  const reader = new FileReader();
  reader.onload = async (evt) => {
    const wb = XLSX.read(evt.target.result, { type: "binary" });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });

    const rejected = [];
    const tempPool = allItems.map((x) => ({ ...x }));
    let newCount = 0;
    let restockCount = 0;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const rawPrice = isFinance ? String(r["Purchase Price"] ?? "").trim() : "0";
      const parsedPrice = rawPrice === "" ? 0 : Number(rawPrice);

      const entry = {
        arrivalDate: formatDDMMYY(r["Date"] ?? r["Arrival Date"] ?? ""),
        itemCode: String(r["Item Code"] || r["Code No"] || "").trim(),
        group: String(r["Group"] || "General").trim(),
        model: String(r["Model"] || r["Item Name"] || "").trim(),
        engineNo: String(r["Engine No"] || r["Engine Number"] || "").trim(),
        frameNo: String(r["Frame No"] || r["Frame Number"] || "").trim(),
        color: String(r["Color"] || "").trim(),
        licenseNo: String(r["License No"] || r["License Number"] || r["License"] || "").trim(),
        township: String(r["Township"] || "").trim(),
        purchasePrice: parsedPrice,
        supplierNote: String(r["Supplier Note"] || "").trim(),
        location: "HO Warehouse",
        status: "Available",
        createdAt: serverTimestamp()
      };

      const check = evaluateMotorcycleEntry(entry, tempPool);
      if (!check.valid) {
        rejected.push(`Row ${i + 2}: ${check.errors.join(" ")}`);
      } else if (check.mode === "RESTOCK") {
        const prevCount = Number(check.targetDoc.restockCount || 0);
        const updatePayload = {
          arrivalDate: entry.arrivalDate,
          group: entry.group,
          model: entry.model,
          color: entry.color,
          licenseNo: entry.licenseNo || check.targetDoc.licenseNo || "",
          township: entry.township || check.targetDoc.township || "",
          supplierNote: entry.supplierNote || `Re-Stocked (${entry.arrivalDate})`,
          location: "HO Warehouse",
          status: "Available",
          restockCount: prevCount + 1
        };
        if (isFinance) updatePayload.purchasePrice = entry.purchasePrice;
        await updateDoc(doc(db, "motorcycles", check.targetDoc.id), updatePayload);
        check.targetDoc.status = "Available";
        check.targetDoc.location = "HO Warehouse";
        restockCount++;
      } else {
        await addDoc(inventoryCol, { ...entry, restockCount: 0 });
        tempPool.push(entry);
        newCount++;
      }
    }

    alert(
      `Import Completed!\n✅ New Purchases: ${newCount}\n♻️ Re-Stocked (Sold Returned): ${restockCount}\n❌ Rejected: ${rejected.length}`
    );
    if (rejected.length > 0) showRejected(rejected);
    e.target.value = "";
  };
  reader.readAsBinaryString(file);
});

document.getElementById("btn-export-purchase").addEventListener("click", () => {
  const isFinance = currentUser?.role === "finance";
  const exportData = allItems.map((item, i) => {
    const row = {
      No: i + 1,
      "Date": formatDDMMYY(item.arrivalDate),
      "Item Code": item.itemCode,
      "Group": item.group,
      "Model": item.model,
      "Engine No": item.engineNo,
      "Frame No": item.frameNo,
      "Color": item.color,
      "License No": item.licenseNo || "",
      "Township": item.township || ""
    };
    if (isFinance) row["Purchase Price"] = Number(item.purchasePrice || 0);
    row["Supplier Note"] = item.supplierNote || "";
    row["Location"] = item.location;
    row["Status"] = item.status;
    row["Re-Stock Count"] = item.restockCount || 0;
    return row;
  });

  const ws = XLSX.utils.json_to_sheet(exportData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Master_Stock");
  XLSX.writeFile(wb, `ATK_Master_Stock_${formatDDMMYY().replace(/\//g, "-")}.xlsx`);
});

document.getElementById("btn-export-stock").addEventListener("click", () => {
  const locFilter = document.getElementById("filter-location").value;
  const available = allItems.filter((i) => i.status === "Available");
  const list = locFilter === "ALL" ? available : available.filter((i) => i.location === locFilter);

  const exportData = list.map((item, i) => ({
    No: i + 1,
    "Location": item.location,
    "Date": formatDDMMYY(item.arrivalDate),
    "Item Code": item.itemCode,
    "Group": item.group,
    "Model": item.model,
    "Engine No": item.engineNo,
    "Frame No": item.frameNo,
    "Color": item.color,
    "License No": item.licenseNo || "",
    "Township": item.township || ""
  }));

  const ws = XLSX.utils.json_to_sheet(exportData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Location_Stock");
  XLSX.writeFile(wb, `ATK_Stock_${locFilter.replace(/\s+/g, "_")}.xlsx`);
});

document.getElementById("btn-dl-transfer-tpl").addEventListener("click", () => {
  const sample = [
    {
      "Transfer Date": formatDDMMYY(),
      "Item Code": "ATK-26001",
      "To Location": "Showroom",
      "Note": "Any-to-Any Batch Transfer"
    }
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Transfer_Template");
  XLSX.writeFile(wb, "ATK_Transfer_Import_Template.xlsx");
});

document.getElementById("transfer-import-input").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (evt) => {
    const wb = XLSX.read(evt.target.result, { type: "binary" });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });

    const rejected = [];
    let successCount = 0;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const code = String(r["Item Code"] || r["Code No"] || "").trim();
      const toLoc = String(r["To Location"] || r["Location"] || "").trim();
      const tDate = formatDDMMYY(r["Transfer Date"] ?? r["Date"] ?? "");
      const note = String(r["Note"] || "").trim();

      if (!code || !toLoc) {
        rejected.push(`Row ${i + 2}: Missing Item Code or To Location.`);
        continue;
      }

      const targetItem = allItems.find(
        (x) => (x.itemCode || "").toLowerCase() === code.toLowerCase() && x.status === "Available"
      );

      if (!targetItem) {
        rejected.push(`Row ${i + 2}: Item Code "${code}" is not Available in stock.`);
        continue;
      }

      if (targetItem.location.toLowerCase() === toLoc.toLowerCase()) {
        rejected.push(`Row ${i + 2}: Item Code "${code}" is already in ${targetItem.location}.`);
        continue;
      }

      const hasPendingSale = allSales.some(
        (s) => (s.itemCode || "").toLowerCase() === code.toLowerCase() && s.approvalStatus === "Pending Approval"
      );
      if (hasPendingSale) {
        rejected.push(`Row ${i + 2}: Item Code "${code}" has a Pending Approval sale.`);
        continue;
      }

      const fromLoc = targetItem.location;
      await updateDoc(doc(db, "motorcycles", targetItem.id), { location: toLoc });
      targetItem.location = toLoc;

      await addDoc(transfersCol, {
        transferDate: tDate,
        itemCode: targetItem.itemCode,
        group: targetItem.group,
        model: targetItem.model,
        color: targetItem.color,
        engineNo: targetItem.engineNo,
        frameNo: targetItem.frameNo,
        fromLocation: fromLoc,
        toLocation: toLoc,
        note: note,
        transferredBy: currentUser.username,
        createdAt: serverTimestamp()
      });
      successCount++;
    }

    alert(`Batch Transfer Completed!\n🚚 Transferred: ${successCount}\n❌ Rejected: ${rejected.length}`);
    if (rejected.length > 0) showRejected(rejected);
    e.target.value = "";
  };
  reader.readAsBinaryString(file);
});

document.getElementById("btn-export-transfer").addEventListener("click", () => {
  const exportData = allTransfers.map((t, i) => ({
    No: i + 1,
    "Transfer Date": formatDDMMYY(t.transferDate),
    "Item Code": t.itemCode,
    "Group": t.group,
    "Model": t.model,
    "Color": t.color,
    "Engine No": t.engineNo,
    "Frame No": t.frameNo,
    "From Location": t.fromLocation,
    "To Location": t.toLocation,
    "Note": t.note || "",
    "Transferred By": t.transferredBy || ""
  }));

  const ws = XLSX.utils.json_to_sheet(exportData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Transfer_History");
  XLSX.writeFile(wb, `ATK_Transfer_History_${formatDDMMYY().replace(/\//g, "-")}.xlsx`);
});

document.getElementById("btn-dl-sale-tpl").addEventListener("click", () => {
  const sample = [
    {
      "Sale Date": formatDDMMYY(),
      "Item Code": "ATK-26001",
      "Customer Name": "U Ba / Branch Name",
      "Phone": "09-123456789",
      "Payment Type": "Cash / Credit / Installment / Branch",
      "Sale Price": 3800000,
      "Commission": 0,
      "Note": "Sample Sale"
    }
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Sale_Template");
  XLSX.writeFile(wb, "ATK_Sale_Import_Template.xlsx");
});

document.getElementById("sale-import-input").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (evt) => {
    const wb = XLSX.read(evt.target.result, { type: "binary" });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });

    const rejected = [];
    let successCount = 0;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const code = String(r["Item Code"] || r["Code No"] || "").trim();
      const sDate = formatDDMMYY(r["Sale Date"] ?? r["Date"] ?? "");
      const customer = String(r["Customer Name"] || r["Customer"] || "Customer").trim();
      const phone = String(r["Phone"] || "").trim();
      const paymentType = String(r["Payment Type"] || "Cash").trim();
      const salePrice = Number(r["Sale Price"] || 0);
      const commission = Number(r["Commission"] || 0);
      const note = String(r["Note"] || "").trim();

      const targetItem = allItems.find(
        (x) => (x.itemCode || "").toLowerCase() === code.toLowerCase() && x.status === "Available"
      );

      if (!targetItem) {
        rejected.push(`Row ${i + 2}: Item Code "${code}" is not Available for sale.`);
        continue;
      }

      const isInstantApprove = targetItem.location === "HO Warehouse";
      const approvalStatus = isInstantApprove ? "Approved" : "Pending Approval";

      await addDoc(salesCol, {
        saleDate: sDate,
        motorcycleId: targetItem.id,
        itemCode: targetItem.itemCode,
        group: targetItem.group,
        model: targetItem.model,
        color: targetItem.color,
        engineNo: targetItem.engineNo,
        frameNo: targetItem.frameNo,
        location: targetItem.location,
        customerName: customer,
        customerPhone: phone,
        paymentType: paymentType,
        salePrice: salePrice,
        commission: commission,
        netSale: salePrice - commission,
        note: note,
        approvalStatus: approvalStatus,
        submittedBy: currentUser.username,
        approvedBy: isInstantApprove ? currentUser.username : "",
        createdAt: serverTimestamp()
      });

      if (isInstantApprove) {
        await updateDoc(doc(db, "motorcycles", targetItem.id), { status: "Sold" });
        targetItem.status = "Sold";
      }
      successCount++;
    }

    alert(`Sale Import Completed!\n💰 Submitted: ${successCount}\n❌ Rejected: ${rejected.length}`);
    if (rejected.length > 0) showRejected(rejected);
    e.target.value = "";
  };
  reader.readAsBinaryString(file);
});

document.getElementById("btn-export-sales").addEventListener("click", () => {
  const exportData = allSales.map((s, i) => ({
    No: i + 1,
    "Sale Date": formatDDMMYY(s.saleDate),
    "Item Code": s.itemCode,
    "Group": s.group,
    "Model": s.model,
    "Color": s.color,
    "Engine No": s.engineNo,
    "Frame No": s.frameNo,
    "Location": s.location,
    "Customer Name": s.customerName,
    "Phone": s.customerPhone || "",
    "Payment Type": s.paymentType,
    "Sale Price": Number(s.salePrice || 0),
    "Commission": Number(s.commission || 0),
    "Net Sale": Number(s.netSale || 0),
    "Approval Status": s.approvalStatus,
    "Submitted By": s.submittedBy || "",
    "Approved By": s.approvedBy || ""
  }));

  const ws = XLSX.utils.json_to_sheet(exportData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Sales_Records");
  XLSX.writeFile(wb, `ATK_Sales_${formatDDMMYY().replace(/\//g, "-")}.xlsx`);
});