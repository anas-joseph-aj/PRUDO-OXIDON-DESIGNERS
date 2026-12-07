const STORAGE_KEY = "prudo-data-v2";
const LEGACY_STORAGE_KEY = "finora-data-v2";
const DEFAULT_CATEGORIES = {
  expense: ["Food & groceries", "Transportation", "Education", "Shopping", "Entertainment", "Health", "Rent", "Bills & utilities", "Subscriptions", "Personal care", "Travel", "Family", "Other"],
  income: ["Salary", "Freelance", "Business", "Part-time", "Bonus", "Gift", "Interest", "Other"]
};
const emptyData = () => ({
  accounts: [], transactions: [], goals: [], reminders: [], debts: [], recurring: [], expectedIncome: [],
  budgets: {}, daily: {},
  payday: { salary: 0, day: 1 },
  settings: { currency: "₹", theme: "light", month: new Date().toISOString().slice(0, 7), customCategories: { expense: [], income: [] }, dateFormat: "DD MMM YYYY" }
});

function loadData() {
  try {
    let saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) {
      const legacySaved = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacySaved) {
        localStorage.setItem(STORAGE_KEY, legacySaved);
        localStorage.removeItem(LEGACY_STORAGE_KEY);
        saved = legacySaved;
      }
    }
    if (!saved) return emptyData();
    const parsed = JSON.parse(saved);
    const fresh = emptyData();
    return {
      ...fresh, ...parsed,
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts.map(a => ({ ...a, openingBalance: Number(a.openingBalance ?? a.balance ?? 0) })) : [],
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
      goals: Array.isArray(parsed.goals) ? parsed.goals : [],
      reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
      debts: Array.isArray(parsed.debts) ? parsed.debts : [],
      recurring: Array.isArray(parsed.recurring) ? parsed.recurring : [],
      expectedIncome: Array.isArray(parsed.expectedIncome) ? parsed.expectedIncome : [],
      budgets: parsed.budgets && typeof parsed.budgets === "object" ? parsed.budgets : {},
      daily: parsed.daily && typeof parsed.daily === "object" ? parsed.daily : {},
      payday: { ...fresh.payday, ...(parsed.payday || {}) },
      settings: { ...fresh.settings, ...(parsed.settings || {}), customCategories: { ...fresh.settings.customCategories, ...((parsed.settings || {}).customCategories || {}) } }
    };
  } catch (error) {
    console.error("PRUDO data could not be loaded from browser storage.", error);
    return emptyData();
  }
}

let data = loadData();
let activeView = "dashboard";
let editing = null;
let selectedCalendarDate = "";
let selectedAccountFilter = "";

const app = document.getElementById("appContent");
const modal = document.getElementById("modalBackdrop");
const modalBody = document.getElementById("modalBody");
const modalTitle = document.getElementById("modalTitle");
const saveModalButton = modal.querySelector('[type="submit"]');

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch (error) {
    console.error("PRUDO could not save data to browser storage.", error);
    toast("Could not save. Check available browser storage.");
    return false;
  }
}
function uid() { return globalThis.crypto?.randomUUID?.() || `prudo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; }
function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function activeMonth() { return data.settings.month || today().slice(0, 7); }
function amount(value) { const result = Number(value); return Number.isFinite(result) ? result : 0; }
function currencyMark() { return data.settings.currency || "₹"; }
function money(value) { return `${currencyMark()}${amount(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`; }
function formatDate(value) {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "—";
  if (data.settings.dateFormat === "MM/DD/YYYY") return date.toLocaleDateString("en-US");
  if (data.settings.dateFormat === "YYYY-MM-DD") return value;
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  }[character]));
}
function getAccount(id) { return data.accounts.find(account => account.id === id); }
function getTransaction(id) { return data.transactions.find(transaction => transaction.id === id); }
function categories(type) {
  return [...new Set([...(DEFAULT_CATEGORIES[type] || []), ...(data.settings.customCategories[type] || [])])];
}
function monthLabel(month = activeMonth()) {
  const [year, value] = month.split("-").map(Number);
  return new Date(year, value - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}
function inMonth(record, month = activeMonth()) { return String(record.date || "").startsWith(month); }
function totalByType(type, month = activeMonth()) {
  return data.transactions.filter(item => item.type === type && inMonth(item, month)).reduce((sum, item) => sum + amount(item.amount), 0);
}
function accountCurrentBalance(account) {
  return amount(account.openingBalance) + data.transactions.reduce((sum, transaction) => {
    const value = amount(transaction.amount);
    if (transaction.type === "income" && transaction.account === account.id) return sum + value;
    if (transaction.type === "expense" && transaction.account === account.id) return sum - value;
    if (transaction.type === "transfer") {
      if (transaction.account === account.id) return sum - value;
      if (transaction.toAccount === account.id) return sum + value;
    }
    if (transaction.type === "borrow" && transaction.account === account.id) return sum + value;
    if (transaction.type === "lend" && transaction.account === account.id) return sum - value;
    if (transaction.type === "borrow repayment" && transaction.account === account.id) return sum - value;
    if (transaction.type === "lending repayment" && transaction.account === account.id) return sum + value;
    return sum;
  }, 0);
}
function totalBalance() { return data.accounts.reduce((sum, account) => sum + accountCurrentBalance(account), 0); }
function accountTypeBalance(type) {
  return data.accounts.filter(account => account.type.toLowerCase() === type.toLowerCase()).reduce((sum, account) => sum + accountCurrentBalance(account), 0);
}
function totalSavings() {
  return data.transactions.filter(t => t.type === "savings-in" || t.type === "savings-out")
    .reduce((sum, t) => sum + (t.type === "savings-in" ? amount(t.amount) : -amount(t.amount)), 0);
}
function outstandingDebt(kind) {
  return data.debts.filter(debt => debt.kind === kind).reduce((sum, debt) => sum + Math.max(0, amount(debt.amount) - debtPaid(debt)), 0);
}
function latestTransactions(list = data.transactions) {
  return [...list].sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
function toast(message) {
  const element = document.getElementById("toast");
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.remove("show"), 2600);
}
function empty(message) { return `<div class="empty-state">${escapeHtml(message)}</div>`; }
function pill(text, className = "") { return `<span class="pill ${className}">${escapeHtml(text)}</span>`; }
function categoryIcon(category) {
  const name = String(category || "").toLowerCase();
  if (/food|grocer|restaurant|dining|meal/.test(name)) return "🍽️";
  if (/transport|fuel|travel|commut|taxi|ride/.test(name)) return /travel/.test(name) ? "✈️" : "🚗";
  if (/education|school|course|book/.test(name)) return "📚";
  if (/shop/.test(name)) return "🛍️";
  if (/entertain|movie|game|music/.test(name)) return "🎬";
  if (/health|medical|pharmacy|doctor/.test(name)) return "🏥";
  if (/rent|home|housing/.test(name)) return "🏠";
  if (/bill|utilit|electric|water|internet/.test(name)) return "⚡";
  if (/subscription/.test(name)) return "🔁";
  if (/personal care|salon|beauty/.test(name)) return "✨";
  if (/family|child/.test(name)) return "👪";
  if (/salary|payroll/.test(name)) return "💼";
  if (/freelance|business|part-time/.test(name)) return "💻";
  if (/bonus|gift/.test(name)) return "🎁";
  if (/interest|invest/.test(name)) return "📈";
  if (/saving/.test(name)) return "🐷";
  if (/borrow|lend|repay/.test(name)) return "🤝";
  return "◈";
}
function categoryLabel(category) {
  const label = category || "Other";
  return `<span class="category-icon" aria-hidden="true">${categoryIcon(label)}</span>${escapeHtml(label)}`;
}
function summaryCard(label, value, meta, icon, featured = "") {
  return `<div class="card summary-card ${featured}"><div class="summary-top"><span class="summary-label">${label}</span><span class="mini-icon">${icon}</span></div><div class="summary-value">${value}</div><div class="summary-meta">${meta}</div></div>`;
}
function actionButton(action, id, label, className = "secondary-btn") {
  return `<button type="button" class="${className}" data-action="${action}" data-id="${escapeHtml(id)}">${label}</button>`;
}
function setView(view) {
  activeView = view;
  document.querySelectorAll(".nav-item").forEach(button => button.classList.toggle("active", button.dataset.view === view));
  document.querySelectorAll("[data-bottom]").forEach(button => button.classList.toggle("active", button.dataset.bottom === view));
  const titles = {
    dashboard: "Financial Overview", accounts: "Accounts", income: "Income", expenses: "Expenses", budget: "Monthly Budget",
    savings: "Savings & Goals", daily: "Daily Tracker", payday: "Payday Planner", borrow: "Borrow & Lend",
    transactions: "Transactions", calendar: "Calendar", reports: "Reports & Analytics", reminders: "Reminders", settings: "Settings",
    about: "About PRUDO"
  };
  document.getElementById("pageTitle").textContent = titles[view] || "PRUDO";
  closeDrawer();
  renderView();
}

function renderView() {
  const badge = document.querySelector(".nav-badge");
  const pendingReminders = data.reminders.filter(reminder => !reminder.done).length;
  if (badge) badge.textContent = String(pendingReminders);
  const notificationDot = document.querySelector(".notification span");
  if (notificationDot) notificationDot.hidden = pendingReminders === 0;
  const renderers = {
    dashboard: renderDashboard, accounts: renderAccounts, income: () => renderTyped("income"), expenses: () => renderTyped("expense"),
    budget: renderBudget, savings: renderSavings, daily: renderDaily, payday: renderPayday, borrow: renderBorrow,
    transactions: renderTransactions, calendar: renderCalendar, reports: renderReports, reminders: renderReminders, settings: renderSettings,
    about: renderAbout
  };
  (renderers[activeView] || renderDashboard)();
}

function renderAbout() {
  app.innerHTML = `<div class="about-page">
    <section class="about-hero card">
      <p class="eyebrow">ABOUT THE APP</p>
      <h2>Meet PRUDO</h2>
      <p>PRUDO is a personal finance workspace designed to make it easier to understand and manage your money. Keep your financial activity organized in one place, with Your Money. Your Control.</p>
      <button class="primary-btn" type="button" data-view="dashboard">Return to dashboard</button>
    </section>
    <div class="about-grid">
      <section class="card about-card">
        <span class="about-icon" aria-hidden="true">◎</span>
        <p class="eyebrow">YOUR WORKSPACE</p>
        <h3>For Manuela</h3>
        <p>This personal workspace helps Manuela keep track of day-to-day finances and work toward her financial goals.</p>
      </section>
      <section class="card about-card">
        <span class="about-icon" aria-hidden="true">▤</span>
        <p class="eyebrow">WHAT YOU CAN DO</p>
        <h3>Money, made clearer</h3>
        <ul>
          <li>Manage accounts, income, expenses, and transactions</li>
          <li>Plan budgets, savings goals, and payday</li>
          <li>Track daily spending, reminders, and reports</li>
          <li>Keep borrow-and-lend activity organized</li>
        </ul>
      </section>
      <section class="card about-card about-maker">
        <span class="about-icon" aria-hidden="true">✦</span>
        <p class="eyebrow">POWERED BY</p>
        <h3>Oxidon Designers</h3>
        <p>Oxidon Designers is the team behind PRUDO, creating a practical personal finance experience for everyday money management.</p>
        <a class="text-link about-link" href="https://linktr.ee/oxidondesigners" target="_blank" rel="noopener noreferrer">Discover Oxidon Designers ↗</a>
      </section>
      <section class="card about-card about-contact">
        <span class="about-icon" aria-hidden="true">✉</span>
        <p class="eyebrow">GET IN TOUCH</p>
        <h3>Contact</h3>
        <p>Questions about PRUDO or Oxidon Designers? Send us an email.</p>
        <a class="about-email about-contact-method" href="mailto:oxidondesigners@gmail.com"><span aria-hidden="true">✉</span>oxidondesigners@gmail.com</a>
        <div class="about-contact-list">
          <a href="tel:9037716906"><span class="about-contact-symbol" aria-hidden="true">☎</span><span><strong>Anas Joseph</strong><span>90377 16906</span></span></a>
          <a href="tel:7306394018"><span class="about-contact-symbol" aria-hidden="true">☎</span><span><strong>Albin Joy</strong><span>7306394018</span></span></a>
        </div>
        <a class="about-email about-linktree about-contact-method" href="https://linktr.ee/oxidondesigners" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">↗</span>Oxidon Designers on Linktree</a>
      </section>
    </div>
  </div>`;
}

function transactionRow(transaction, actions = true) {
  const sign = ["expense", "lend", "borrow repayment", "savings-out"].includes(transaction.type) ? "−" : "+";
  const icon = transaction.type === "income" ? "↗" : transaction.type === "transfer" ? "⇄" : transaction.type.startsWith("savings") ? "◎" : "↘";
  const account = getAccount(transaction.account);
  return `<div class="transaction-row">
    <div class="txn-icon ${transaction.type === "expense" ? "expense" : transaction.type.startsWith("savings") ? "savings" : ""}">${icon}</div>
    <div class="txn-name"><strong>${escapeHtml(transaction.description || transaction.category || "Transaction")}</strong><span>${categoryLabel(transaction.category || transaction.type)}</span></div>
    <div class="txn-category">${escapeHtml(account?.name || "—")}${transaction.type === "transfer" ? ` → ${escapeHtml(getAccount(transaction.toAccount)?.name || "—")}` : ""}</div>
    <div class="txn-date">${formatDate(transaction.date)}</div>
    <div class="txn-amount ${sign === "+" ? "income" : ""}">${sign}${money(transaction.amount)}</div>
    ${actions ? `<div class="row-actions">${actionButton("edit-transaction", transaction.id, "Edit")}${actionButton("delete-transaction", transaction.id, "Delete")}</div>` : ""}
  </div>`;
}
function transactionTable(transactions) {
  if (!transactions.length) return empty("No records yet. Add your first entry to get started.");
  return `<div class="table-scroll"><table><thead><tr><th>Date</th><th>Description</th><th>Type</th><th>Category</th><th>Account</th><th>Amount</th><th></th></tr></thead><tbody>
    ${transactions.map(t => `<tr><td>${formatDate(t.date)}</td><td>${escapeHtml(t.description)}</td><td>${pill(t.type)}</td><td>${escapeHtml(t.category || "—")}</td><td>${escapeHtml(getAccount(t.account)?.name || "—")}</td><td><strong>${money(t.amount)}</strong></td><td class="row-actions">${actionButton("edit-transaction", t.id, "Edit")}${actionButton("delete-transaction", t.id, "Delete")}</td></tr>`).join("")}
    </tbody></table></div>`;
}
function cashFlowChart() {
  const [year, month] = activeMonth().split("-").map(Number);
  const months = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(year, month - 1 - (6 - index), 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    return { key, label: date.toLocaleDateString("en-IN", { month: "short" }), income: totalByType("income", key), expense: totalByType("expense", key) };
  });
  const maximum = Math.max(0, ...months.flatMap(m => [m.income, m.expense]));
  const scale = Math.max(1, maximum);
  const point = (value, index) => `${38 + index * 95.3},${172 - value / scale * 126}`;
  const income = months.map((m, i) => point(m.income, i)).join(" ");
  const expense = months.map((m, i) => point(m.expense, i)).join(" ");
  return `<div class="chart-wrap"><svg class="chart-svg" viewBox="0 0 620 210" preserveAspectRatio="none" aria-label="Income and expense chart">
    <g class="chart-grid"><line x1="38" y1="20" x2="610" y2="20"/><line x1="38" y1="58" x2="610" y2="58"/><line x1="38" y1="96" x2="610" y2="96"/><line x1="38" y1="134" x2="610" y2="134"/><line x1="38" y1="172" x2="610" y2="172"/></g>
    <text class="chart-label" x="2" y="23">${money(maximum)}</text><text class="chart-label" x="2" y="61">${money(maximum * .75)}</text><text class="chart-label" x="2" y="99">${money(maximum * .5)}</text><text class="chart-label" x="2" y="137">${money(maximum * .25)}</text><text class="chart-label" x="18" y="175">0</text>
    <polyline class="chart-line-income" points="${income}"/><polyline class="chart-line-expense" points="${expense}"/>
    ${months.map((m, i) => `<text class="chart-label" x="${38 + i * 95.3}" y="195">${m.label}</text>`).join("")}
    </svg></div><div class="legend"><span><i style="background:#2f8064"></i>Income</span><span><i style="background:#aab5af"></i>Expenses</span></div>`;
}
function renderDashboard() {
  const income = totalByType("income"), expenses = totalByType("expense"), savings = totalSavings();
  const recent = latestTransactions().slice(0, 4);
  const balance = totalBalance();
  const savingsRate = income ? Math.round(savings / income * 100) : 0;
  const spendRate = income ? Math.round(expenses / income * 100) : 0;
  const budgetRemaining = amount(budgetFor().total) - expenses;
  const expenseByCategory = {};
  data.transactions.filter(t => t.type === "expense" && inMonth(t)).forEach(t => { expenseByCategory[t.category || "Other"] = (expenseByCategory[t.category || "Other"] || 0) + amount(t.amount); });
  const categoriesSpent = Object.entries(expenseByCategory).sort((a, b) => b[1] - a[1]);
  app.innerHTML = `<div class="dashboard-layout"><div class="card home-entry">
      <div class="home-entry-copy"><span>QUICK ENTRY</span><strong>Record a transaction</strong></div>
      <div class="home-entry-actions">
        <button class="home-entry-btn income-entry" data-action="new-transaction" data-type="income">＋ Add income</button>
        <button class="home-entry-btn expense-entry" data-action="new-transaction" data-type="expense">＋ Add expense</button>
      </div>
    </div>
    <div class="summary-grid">
      ${summaryCard("Total balance", money(balance), `Across ${data.accounts.length} accounts`, "◎", "featured")}
      ${summaryCard("Monthly income", money(income), monthLabel(), "↗")}
      ${summaryCard("Monthly expenses", money(expenses), monthLabel(), "↘")}
      ${summaryCard("Total savings", money(savings), `${savingsRate}% of monthly income`, "◇")}
      ${summaryCard("Cash available", money(accountTypeBalance("cash")), "Cash accounts", "₹")}
      ${summaryCard("Bank balance", money(accountTypeBalance("bank")), "Bank accounts", "▦")}
      ${summaryCard("Budget remaining", money(budgetRemaining), budgetRemaining < 0 ? "Over budget" : monthLabel(), "◫")}
      ${summaryCard("Money to receive", money(outstandingDebt("lend")), "Outstanding lending", "↗")}
      ${summaryCard("Money to repay", money(outstandingDebt("borrow")), "Outstanding borrowing", "↘")}
    </div>
    <div class="card panel dashboard-cashflow"><div class="panel-head"><div><h2>Cash flow</h2><p>${monthLabel()} income and expenses</p></div><button class="text-link" data-view="reports">Reports</button></div>${cashFlowChart()}</div>
    <div class="card generic-card transactions-card dashboard-spending"><div class="panel-head"><div><h2>Spending by category</h2><p>${monthLabel()}</p></div><button class="text-link" data-view="expenses">View expenses</button></div>${categoriesSpent.length ? categoriesSpent.slice(0, 5).map(([category, value]) => `<div class="budget-row"><div><strong>${categoryLabel(category)}</strong><span>${money(value)} · ${expenses ? Math.round(value / expenses * 100) : 0}%</span></div><div class="progress"><span style="width:${expenses ? value / expenses * 100 : 0}%"></span></div></div>`).join("") : empty("No spending recorded this month.")}</div>
    <div class="card panel transactions-card dashboard-recent"><div class="panel-head"><div><h2>Recent activity</h2><p>Your latest entries</p></div><button class="text-link" data-view="transactions">View all</button></div>${recent.length ? recent.map(t => transactionRow(t, false)).join("") : empty("No transactions yet. Add a transaction to see it here.")}</div>
    <div class="card panel dashboard-overview"><div class="panel-head"><div><h2>Monthly overview</h2><p>${monthLabel()}</p></div></div>
      <div class="health-metrics"><div class="health-metric"><strong>${money(income - expenses)}</strong><span>Net cash flow</span></div><div class="health-metric"><strong>${savingsRate}%</strong><span>Savings rate</span></div><div class="health-metric"><strong>${spendRate}%</strong><span>Spent vs income</span></div></div>
    </div></div>`;
}
function renderAccounts() {
  app.innerHTML = `<div class="panel-head"><div><h2>Accounts</h2><p>${money(totalBalance())} total balance</p></div><button class="primary-btn" data-action="new-account">＋ Add account</button></div>
    ${data.accounts.length ? `<div class="generic-grid">${data.accounts.map(account => `<div class="card account-card">
      <div class="account-card-head"><span class="mini-icon">${account.type === "Cash" ? "₹" : "▦"}</span><span class="pill">${escapeHtml(account.type)}</span></div>
      <h3>${escapeHtml(account.name)}</h3><strong>${money(accountCurrentBalance(account))}</strong>
      <div class="stat-line"><span>Opening balance</span><span>${money(account.openingBalance)}</span></div>
      <div class="row-actions">${actionButton("account-history", account.id, "Activity")}${actionButton("edit-account", account.id, "Edit")}${actionButton("delete-account", account.id, "Delete")}</div>
      </div>`).join("")}</div>` : `<div class="card">${empty("No accounts yet. Add cash, bank, savings, or a custom account.")}</div>`}
    <div class="card panel transactions-card"><div class="panel-head"><div><h2>Account activity</h2><p>Latest account entries</p></div></div>${latestTransactions().slice(0, 5).map(t => transactionRow(t)).join("") || empty("No account activity yet.")}</div>`;
}
function renderTyped(type) {
  const list = latestTransactions(data.transactions.filter(t => t.type === type));
  const title = type === "income" ? "Income records" : "Expense records";
  app.innerHTML = `<div class="panel-head"><div><h2>${title}</h2><p>${money(totalByType(type))} in ${monthLabel()}</p></div><button class="primary-btn" data-action="new-transaction" data-type="${type}">＋ Add ${type}</button></div>
    <div class="card table-card">${transactionTable(list)}</div>`;
}
function budgetFor(month = activeMonth()) {
  return data.budgets[month] || { total: 0, needs: 0, wants: 0, savings: 0, categories: {} };
}
function renderBudget() {
  const budget = budgetFor();
  const spent = totalByType("expense");
  const allocated = amount(budget.total);
  const days = new Date(Number(activeMonth().slice(0, 4)), Number(activeMonth().slice(5, 7)), 0).getDate();
  const remaining = allocated - spent;
  const expenseCategories = categories("expense");
  const rows = expenseCategories.map(category => {
    const cap = amount(budget.categories?.[category]);
    const used = data.transactions.filter(t => t.type === "expense" && inMonth(t) && t.category === category).reduce((sum, t) => sum + amount(t.amount), 0);
    return `<div class="budget-row"><div><strong>${categoryLabel(category)}</strong><span>${money(used)} / ${money(cap)}</span></div><div class="progress"><span style="width:${cap ? Math.min(100, used / cap * 100) : 0}%"></span></div></div>`;
  }).join("");
  app.innerHTML = `<div class="panel-head"><div><h2>Budget planner</h2><p>Select a month to view or edit allocations</p></div><input class="inline-date" type="month" id="budgetMonth" value="${activeMonth()}"></div>
    <div class="summary-grid">${summaryCard("Monthly budget", money(allocated), monthLabel(), "◫")}${summaryCard("Spent", money(spent), `${allocated ? Math.round(spent / allocated * 100) : 0}% used`, "↘")}${summaryCard("Remaining", money(remaining), remaining < 0 ? "Over budget" : "Available", "◎", remaining < 0 ? "over-budget" : "")}${summaryCard("Daily allowance", money(Math.max(0, remaining) / Math.max(1, days)), "Based on remaining days", "◷")}</div>
    <div class="card generic-card"><div class="panel-head"><div><h2>Monthly allocations</h2><p>Plan your needs, wants, and savings</p></div><button class="secondary-btn" data-action="edit-budget">Edit allocation</button></div>
      <div class="stat-line"><span>Needs</span><strong>${money(budget.needs)}</strong></div><div class="stat-line"><span>Wants</span><strong>${money(budget.wants)}</strong></div><div class="stat-line"><span>Savings</span><strong>${money(budget.savings)}</strong></div></div>
    <div class="card generic-card transactions-card"><div class="panel-head"><div><h2>Category budgets</h2><p>Monitor individual spending limits</p></div><button class="secondary-btn" data-action="new-category-budget">＋ Add category limit</button></div>${rows}</div>`;
}
function goalSaved(goalId) {
  return data.transactions.filter(t => t.goalId === goalId && (t.type === "savings-in" || t.type === "savings-out"))
    .reduce((sum, t) => sum + (t.type === "savings-in" ? amount(t.amount) : -amount(t.amount)), 0);
}
function renderSavings() {
  const saved = totalSavings();
  const goalCards = data.goals.map(goal => {
    const goalAmount = goalSaved(goal.id), target = amount(goal.target);
    return `<div class="card generic-card"><div class="account-card-head"><h3>${escapeHtml(goal.name)}</h3><span class="pill">${target ? Math.min(100, Math.round(goalAmount / target * 100)) : 0}%</span></div>
      <div class="stat-line"><span>Saved / target</span><strong>${money(goalAmount)} / ${money(target)}</strong></div><div class="progress"><span style="width:${target ? Math.min(100, goalAmount / target * 100) : 0}%;background:${escapeHtml(goal.color || "#2f8064")}"></span></div>
      <div class="stat-line"><span>Due ${formatDate(goal.date)}</span><span>${money(Math.max(0, target - goalAmount))} to go</span></div>
      <div class="row-actions">${actionButton("goal-deposit", goal.id, "Add money")}${actionButton("goal-withdraw", goal.id, "Withdraw")}${actionButton("edit-goal", goal.id, "Edit")}${actionButton("delete-goal", goal.id, "Delete")}</div></div>`;
  }).join("");
  app.innerHTML = `<div class="summary-grid">${summaryCard("Total savings", money(saved), "Net savings deposits", "◎", "featured")}${summaryCard("Active goals", String(data.goals.length), "Savings targets", "◷")}</div>
    <div class="panel-head"><div><h2>Savings goals</h2><p>Track progress toward your targets</p></div><button class="primary-btn" data-action="new-goal">＋ New goal</button></div>
    ${goalCards ? `<div class="generic-grid">${goalCards}</div>` : `<div class="card">${empty("No savings goals yet. Create a goal to start tracking progress.")}</div>`}
    <div class="card panel transactions-card"><div class="panel-head"><div><h2>Savings activity</h2><p>Deposits and withdrawals</p></div><button class="secondary-btn" data-action="new-savings">＋ Add savings</button></div>
    ${latestTransactions(data.transactions.filter(t => t.type === "savings-in" || t.type === "savings-out")).map(t => transactionRow(t)).join("") || empty("No savings activity yet.")}</div>`;
}
function dailyTotals(date) {
  const rows = data.transactions.filter(t => t.date === date);
  const income = rows.filter(t => t.type === "income").reduce((sum, t) => sum + amount(t.amount), 0);
  const expense = rows.filter(t => t.type === "expense").reduce((sum, t) => sum + amount(t.amount), 0);
  const opening = amount(data.daily[date]?.opening);
  return { rows, income, expense, opening, closing: opening + income - expense };
}
function renderDaily() {
  const date = data.settings.selectedDay || today();
  const totals = dailyTotals(date);
  app.innerHTML = `<div class="panel-head"><div><h2>Daily tracker</h2><p>Opening and closing balance</p></div><input class="inline-date" type="date" id="dailyDate" value="${date}"></div>
    <div class="summary-grid">${summaryCard("Opening balance", money(totals.opening), formatDate(date), "◷")}${summaryCard("Today's income", money(totals.income), `${totals.rows.filter(t => t.type === "income").length} entries`, "↗")}${summaryCard("Today's expenses", money(totals.expense), `${totals.rows.filter(t => t.type === "expense").length} entries`, "↘")}${summaryCard("Closing balance", money(totals.closing), formatDate(date), "◎", "featured")}</div>
    <div class="card generic-card"><div class="panel-head"><div><h2>Daily notes</h2><p>Record opening balance and notes for this date</p></div><button class="secondary-btn" data-action="edit-day" data-date="${date}">Edit day</button></div><p>${escapeHtml(data.daily[date]?.notes || "No notes for this day.")}</p></div>
    <div class="card panel transactions-card"><div class="panel-head"><div><h2>Daily activity</h2><p>${formatDate(date)}</p></div><button class="primary-btn" data-action="new-transaction" data-type="expense">＋ Add entry</button></div>
    ${latestTransactions(totals.rows).map(t => transactionRow(t)).join("") || empty("No transactions on this date.")}</div>`;
}
function renderPayday() {
  const salary = amount(data.payday.salary);
  const paydayDate = Number(data.payday.day) || 1;
  const [year, month] = activeMonth().split("-").map(Number);
  const next = new Date(year, month - 1, paydayDate);
  if (next < new Date(`${today()}T00:00:00`)) next.setMonth(next.getMonth() + 1);
  const daysLeft = Math.max(0, Math.ceil((next - new Date(`${today()}T00:00:00`)) / 86400000));
  const salaryReceived = data.transactions.some(t => t.type === "income" && t.category.toLowerCase() === "salary" && inMonth(t));
  const expected = data.expectedIncome.filter(item => !item.received);
  const expectedTotal = expected.filter(item => inMonth(item)).reduce((sum, item) => sum + amount(item.amount), 0);
  app.innerHTML = `<div class="summary-grid">${summaryCard("Monthly salary", money(salary), "Expected salary", "↗", "featured")}${summaryCard("Payday", String(paydayDate), "Day of each month", "◷")}${summaryCard("Next payday", daysLeft ? `${daysLeft} days` : "Today", formatDate(next.toISOString().slice(0, 10)), "▣")}${summaryCard("Expected extra income", money(expectedTotal), monthLabel(), "◎")}</div>
    <div class="card generic-card"><div class="panel-head"><div><h2>Payday settings</h2><p>Plan income around payday</p></div><button class="primary-btn" data-action="edit-payday">Edit settings</button></div><div class="stat-line"><span>Expected monthly salary</span><strong>${money(salary)}</strong></div><div class="stat-line"><span>Payday date</span><strong>${paydayDate}</strong></div><div class="row-actions"><button class="secondary-btn" data-action="record-salary">Record salary received</button></div></div>
    <div class="card generic-card transactions-card"><div class="panel-head"><div><h2>Expected extra income</h2><p>Record it as received when it arrives</p></div><button class="secondary-btn" data-action="new-expected-income">＋ Add expected income</button></div>
    ${data.expectedIncome.length ? data.expectedIncome.map(item => `<div class="debt-row"><div><strong>${escapeHtml(item.description)}</strong><span>${formatDate(item.date)} · ${getAccount(item.account)?.name || "No account selected"}</span></div><strong>${money(item.amount)}</strong><div class="row-actions">${item.received ? pill("Received", "complete") : actionButton("receive-expected-income", item.id, "Mark received")}${actionButton("edit-expected-income", item.id, "Edit")}${actionButton("delete-expected-income", item.id, "Delete")}</div></div>`).join("") : empty("No expected income planned.")}</div>
    <div class="card panel transactions-card"><div class="panel-head"><div><h2>Salary history</h2></div></div>${transactionTable(latestTransactions(data.transactions.filter(t => t.type === "income" && t.category.toLowerCase() === "salary")))}</div>`;
}
function debtPaid(debt) {
  return data.transactions.filter(t => t.debtId === debt.id && (t.type === "borrow repayment" || t.type === "lending repayment")).reduce((sum, t) => sum + amount(t.amount), 0);
}
function renderBorrow() {
  const borrow = data.debts.filter(d => d.kind === "borrow");
  const lend = data.debts.filter(d => d.kind === "lend");
  const list = (items) => items.map(debt => {
    const remaining = Math.max(0, amount(debt.amount) - debtPaid(debt));
    return `<div class="debt-row"><div><strong>${escapeHtml(debt.person)}</strong><span>${escapeHtml(debt.notes || (debt.kind === "borrow" ? "Borrowed" : "Lent"))} · Due ${formatDate(debt.dueDate)}</span></div><strong>${money(remaining)}</strong><div class="row-actions">${remaining > 0 ? actionButton("repay-debt", debt.id, debt.kind === "borrow" ? "Repay" : "Record received") : pill("Settled", "complete")}${actionButton("edit-debt", debt.id, "Edit")}${actionButton("delete-debt", debt.id, "Delete")}</div></div>`;
  }).join("");
  app.innerHTML = `<div class="summary-grid">${summaryCard("Outstanding borrowed", money(borrow.reduce((s, d) => s + Math.max(0, amount(d.amount) - debtPaid(d)), 0)), `${borrow.length} records`, "↘")}${summaryCard("Outstanding lent", money(lend.reduce((s, d) => s + Math.max(0, amount(d.amount) - debtPaid(d)), 0)), `${lend.length} records`, "↗")}</div>
    <div class="panel-head"><div><h2>Borrow & lend</h2><p>Track money owed and receivable</p></div><button class="primary-btn" data-action="new-debt">＋ Add record</button></div>
    <div class="generic-grid"><div class="card generic-card"><h3>Borrowed</h3>${list(borrow) || empty("No borrowed money.")}</div><div class="card generic-card"><h3>Lent</h3>${list(lend) || empty("No money lent.")}</div></div>`;
}
function renderTransactions() {
  app.innerHTML = `<div class="panel-head"><div><h2>Transactions</h2><p>${data.transactions.length} records</p></div><div class="row-actions"><button class="secondary-btn" data-action="export-csv">⇩ Export CSV</button><button class="primary-btn" data-action="new-transaction">＋ Add</button></div></div>
    <div class="filter-row"><input id="transactionSearch" type="search" placeholder="Search descriptions or categories"><select id="transactionTypeFilter"><option value="">All types</option>${["income","expense","transfer","savings-in","savings-out","borrow","lend","borrow repayment","lending repayment"].map(type => `<option value="${escapeHtml(type)}">${escapeHtml(type)}</option>`).join("")}</select><select id="transactionAccountFilter"><option value="">All accounts</option>${data.accounts.map(a => `<option value="${a.id}" ${selectedAccountFilter === a.id ? "selected" : ""}>${escapeHtml(a.name)}</option>`).join("")}</select><input id="transactionMonthFilter" type="month" value="${activeMonth()}"></div>
    <div class="card table-card" id="transactionRows">${transactionTable(latestTransactions())}</div>`;
}
function calendarMonthShift(month, shift) {
  const [year, value] = month.split("-").map(Number);
  const date = new Date(year, value - 1 + shift, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}
function renderCalendar() {
  const month = activeMonth();
  const [year, value] = month.split("-").map(Number);
  const firstDay = new Date(year, value - 1, 1).getDay();
  const offset = (firstDay + 6) % 7;
  const days = new Date(year, value, 0).getDate();
  const cells = Array.from({ length: offset }, () => "<span></span>");
  for (let day = 1; day <= days; day++) {
    const date = `${month}-${String(day).padStart(2, "0")}`;
    const entries = data.transactions.filter(t => t.date === date);
    const sum = entries.reduce((s, t) => s + (t.type === "income" ? amount(t.amount) : t.type === "expense" ? -amount(t.amount) : 0), 0);
    cells.push(`<button class="calendar-day ${date === selectedCalendarDate ? "selected" : ""} ${entries.length ? "has-entry" : ""}" data-action="select-day" data-date="${date}"><strong>${day}</strong>${entries.length ? `<small>${money(sum)}</small>` : ""}</button>`);
  }
  const selected = selectedCalendarDate && selectedCalendarDate.startsWith(month) ? data.transactions.filter(t => t.date === selectedCalendarDate) : [];
  app.innerHTML = `<div class="card panel"><div class="panel-head"><div><h2>${monthLabel(month)}</h2><p>Tap a day to see transactions</p></div><div class="row-actions"><button class="icon-btn" data-action="calendar-shift" data-shift="-1" aria-label="Previous month">‹</button><button class="icon-btn" data-action="calendar-shift" data-shift="1" aria-label="Next month">›</button></div></div>
    <div class="calendar-grid">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(day => `<span class="weekday">${day}</span>`).join("")}${cells.join("")}</div></div>
    ${selectedCalendarDate ? `<div class="card panel transactions-card"><div class="panel-head"><div><h2>${formatDate(selectedCalendarDate)}</h2><p>Selected day activity</p></div></div>${selected.map(t => transactionRow(t)).join("") || empty("No transactions on this date.")}</div>` : ""}`;
}
function renderReports() {
  const income = totalByType("income"), expense = totalByType("expense");
  const totals = {};
  data.transactions.filter(t => t.type === "expense" && inMonth(t)).forEach(t => { totals[t.category || "Other"] = (totals[t.category || "Other"] || 0) + amount(t.amount); });
  const sorted = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  const avg = expense / (new Date().getDate() || 1);
  app.innerHTML = `<div class="summary-grid">${summaryCard("Net cash flow", money(income - expense), monthLabel(), "↗", "featured")}${summaryCard("Monthly income", money(income), monthLabel(), "↗")}${summaryCard("Monthly expenses", money(expense), monthLabel(), "↘")}${summaryCard("Average daily expense", money(avg), monthLabel(), "◷")}</div>
    <div class="card panel"><div class="panel-head"><div><h2>Income vs expenses</h2><p>Last seven months</p></div><button class="secondary-btn" data-action="export-csv">Export CSV</button></div>${cashFlowChart()}</div>
    <div class="card generic-card transactions-card"><div class="panel-head"><div><h2>Spending by category</h2><p>${monthLabel()}</p></div></div>${sorted.length ? sorted.map(([category, value]) => `<div class="budget-row"><div><strong>${categoryLabel(category)}</strong><span>${money(value)} · ${expense ? Math.round(value / expense * 100) : 0}%</span></div><div class="progress"><span style="width:${expense ? value / expense * 100 : 0}%"></span></div></div>`).join("") : empty("No expenses to report yet.")}<div class="stat-line"><span>Needs</span><strong>${money(data.transactions.filter(t => t.type === "expense" && t.classification === "needs" && inMonth(t)).reduce((s, t) => s + amount(t.amount), 0))}</strong></div><div class="stat-line"><span>Wants</span><strong>${money(data.transactions.filter(t => t.type === "expense" && t.classification === "wants" && inMonth(t)).reduce((s, t) => s + amount(t.amount), 0))}</strong></div></div>`;
}
function renderReminders() {
  const reminders = [...data.reminders].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  app.innerHTML = `<div class="panel-head"><div><h2>Reminders</h2><p>${reminders.filter(r => !r.done).length} upcoming reminders</p></div><button class="primary-btn" data-action="new-reminder">＋ New reminder</button></div>
    ${reminders.length ? `<div class="generic-grid">${reminders.map(reminder => `<div class="card generic-card"><div class="account-card-head"><span class="mini-icon">♢</span>${pill(reminder.done ? "Done" : formatDate(reminder.date), reminder.done ? "complete" : "")}</div><h3>${escapeHtml(reminder.title)}</h3><p>${escapeHtml(reminder.notes || reminder.type || "Reminder")}</p>${reminder.amount ? `<strong>${money(reminder.amount)}</strong>` : ""}<div class="row-actions">${actionButton(reminder.done ? "undo-reminder" : "complete-reminder", reminder.id, reminder.done ? "Undo" : "Mark done")}${actionButton("edit-reminder", reminder.id, "Edit")}${actionButton("delete-reminder", reminder.id, "Delete")}</div></div>`).join("")}</div>` : `<div class="card">${empty("No reminders yet. Add bills, payday, or goal reminders.")}</div>`}
    <div class="card generic-card transactions-card"><div class="panel-head"><div><h2>Recurring transactions</h2><p>Schedules do not change balances until manually recorded</p></div><button class="secondary-btn" data-action="new-recurring">＋ Add schedule</button></div>
      ${data.recurring.length ? data.recurring.map(item => `<div class="stat-line"><span>${escapeHtml(item.description)} · ${escapeHtml(item.frequency)} · ${money(item.amount)}</span><div class="row-actions">${actionButton("record-recurring", item.id, "Record now")}${actionButton("edit-recurring", item.id, "Edit")}${actionButton("delete-recurring", item.id, "Delete")}</div></div>`).join("") : empty("No recurring schedules.")}</div>`;
}
function renderSettings() {
  const categoriesHtml = ["expense", "income"].map(type => `<div><h3>${type === "expense" ? "Expense" : "Income"} categories</h3>${categories(type).map(category => `<div class="stat-line"><span>${categoryLabel(category)}</span>${(data.settings.customCategories[type] || []).includes(category) ? actionButton("delete-category", `${type}|${category}`, "Remove") : ""}</div>`).join("")}</div>`).join("");
  app.innerHTML = `<div class="generic-grid settings-grid">
    <div class="card generic-card"><h3>Preferences</h3><label class="setting-field">Currency<select id="currencySetting"><option value="₹">Indian Rupee ₹</option><option value="$">US Dollar $</option><option value="€">Euro €</option><option value="£">Pound £</option></select></label><label class="setting-field">Date format<select id="dateFormatSetting"><option>DD MMM YYYY</option><option>MM/DD/YYYY</option><option>YYYY-MM-DD</option></select></label><div class="row-actions"><button class="secondary-btn" data-action="new-category">＋ Add category</button></div></div>
    <div class="card generic-card"><h3>Appearance & data</h3><div class="stat-line"><span>Theme</span><button class="secondary-btn" data-action="toggle-theme">${data.settings.theme === "dark" ? "Switch to light" : "Switch to dark"}</button></div><div class="stat-line"><span>Last backup</span><span>${data.settings.lastBackup ? formatDate(data.settings.lastBackup) : "Not backed up"}</span></div><div class="row-actions"><button class="secondary-btn" data-action="backup">Download backup</button><label class="secondary-btn file-button">Restore backup<input type="file" id="restoreFile" accept="application/json,.json" hidden></label></div><div class="row-actions"><button class="secondary-btn" data-action="export-csv">Export transactions CSV</button><button class="secondary-btn danger-btn" data-action="clear-data">Clear all data</button></div></div>
    </div><div class="card generic-card transactions-card"><div class="panel-head"><div><h2>Categories</h2><p>Customize entries to match your finances</p></div></div><div class="generic-grid">${categoriesHtml}</div></div>`;
  document.getElementById("currencySetting").value = currencyMark();
  document.getElementById("dateFormatSetting").value = data.settings.dateFormat;
}

function field(name, label, value = "", type = "text", required = false, extra = "") {
  return `<label>${label}<input name="${name}" type="${type}" value="${escapeHtml(value)}" ${required ? "required" : ""} ${extra}></label>`;
}
function selectField(name, label, options, value, required = false) {
  return `<label>${label}<select name="${name}" ${required ? "required" : ""}>${options.map(option => `<option value="${escapeHtml(option.value)}" ${String(option.value) === String(value) ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}</select></label>`;
}
function accountOptions(selected = "") {
  return [{ value: "", label: data.accounts.length ? "Choose an account" : "No accounts yet — create one first" }, ...data.accounts.map(account => ({ value: account.id, label: `${account.name} (${money(accountCurrentBalance(account))})` }))];
}
function showEditor(kind, id = "", extra = {}) {
  const collections = { account: data.accounts, transaction: data.transactions, goal: data.goals, reminder: data.reminders, debt: data.debts, recurring: data.recurring, expectedIncome: data.expectedIncome };
  const record = id && collections[kind] ? collections[kind].find(item => item.id === id) : null;
  editing = { kind, id: record?.id || "", extra };
  const heading = `${record ? "Edit" : "Add"} ${kind === "transaction" ? "transaction" : kind === "goalMove" ? "savings entry" : kind === "categoryBudget" ? "category budget" : kind}`;
  modalTitle.textContent = heading[0].toUpperCase() + heading.slice(1);
  document.querySelector(".modal-head .eyebrow").textContent = record ? "EDIT ENTRY" : "NEW ENTRY";
  saveModalButton.textContent = record ? "Save changes" : "Save";
  let html = '<form id="editorForm"><div class="form-grid">';
  if (kind === "account") {
    html += field("name", "Account name", record?.name || "", "text", true);
    html += selectField("type", "Account type", ["Cash", "Bank", "Savings", "Custom"].map(x => ({ value: x, label: x })), record?.type || "Bank", true);
    html += field("openingBalance", "Opening balance", record?.openingBalance ?? 0, "number", true, 'min="0" step="0.01"');
  } else if (kind === "transaction") {
    const type = extra.type || record?.type || "expense";
    html += selectField("type", "Transaction type", ["income", "expense", "savings-in", "savings-out", "transfer"].map(x => ({ value: x, label: ({ "savings-in": "Savings deposit", "savings-out": "Savings withdrawal", transfer: "Transfer" })[x] || x[0].toUpperCase() + x.slice(1) })), type, true);
    html += field("amount", "Amount", record?.amount || "", "number", true, 'min="0.01" step="0.01"');
    html += field("date", "Date", record?.date || today(), "date", true);
    html += selectField("account", type === "transfer" ? "From account" : "Account", accountOptions(record?.account), record?.account || "", true);
    html += `<div class="full" id="destinationField" style="display:${type === "transfer" ? "block" : "none"}">${selectField("toAccount", "To account", accountOptions(record?.toAccount), record?.toAccount || "", type === "transfer")}</div>`;
    html += field("category", "Category", record?.category || (type === "income" ? "Salary" : type.startsWith("savings") ? "Savings" : "Other"), "text", true, 'list="categoryOptions"');
    html += `<datalist id="categoryOptions">${categories(type === "income" ? "income" : "expense").map(c => `<option value="${escapeHtml(c)}"></option>`).join("")}</datalist>`;
    html += field("description", "Description", record?.description || "", "text", true);
    html += selectField("classification", "Spending type", [{ value: "needs", label: "Needs" }, { value: "wants", label: "Wants" }], record?.classification || "needs");
  } else if (kind === "goal") {
    html += field("name", "Goal name", record?.name || "", "text", true);
    html += field("target", "Target amount", record?.target || "", "number", true, 'min="0.01" step="0.01"');
    html += field("date", "Target date", record?.date || today(), "date");
  } else if (kind === "goalMove") {
    const goal = data.goals.find(item => item.id === extra.goalId);
    html += `<input type="hidden" name="goalId" value="${escapeHtml(extra.goalId || "")}">`;
    html += `<p class="full">Goal: <strong>${escapeHtml(goal?.name || "")}</strong> · Current saved amount: ${money(goalSaved(extra.goalId))}</p>`;
    html += selectField("direction", "Action", [{ value: "deposit", label: "Add money" }, { value: "withdraw", label: "Withdraw money" }], extra.direction || "deposit", true);
    html += field("amount", "Amount", "", "number", true, 'min="0.01" step="0.01"');
    html += field("date", "Date", today(), "date", true);
    html += field("description", "Note", "", "text");
  } else if (kind === "reminder") {
    html += field("title", "Reminder", record?.title || "", "text", true);
    html += field("date", "Due date", record?.date || today(), "date", true);
    html += field("amount", "Amount (optional)", record?.amount || "", "number", false, 'min="0" step="0.01"');
    html += field("type", "Type", record?.type || "Bill", "text");
    html += field("notes", "Notes", record?.notes || "", "text");
  } else if (kind === "expectedIncome") {
    html += field("description", "Income source", record?.description || "", "text", true);
    html += field("amount", "Expected amount", record?.amount || "", "number", true, 'min="0.01" step="0.01"');
    html += field("date", "Expected date", record?.date || today(), "date", true);
    html += selectField("account", "Receiving account", accountOptions(record?.account), record?.account || "", true);
  } else if (kind === "debt") {
    html += selectField("kind", "Record type", [{ value: "borrow", label: "I borrowed" }, { value: "lend", label: "I lent" }], record?.kind || extra.kind || "borrow", true);
    html += field("person", "Person", record?.person || "", "text", true);
    html += field("amount", "Amount", record?.amount || "", "number", true, 'min="0.01" step="0.01"');
    html += field("date", "Date", record?.date || today(), "date", true);
    html += field("dueDate", "Due date", record?.dueDate || today(), "date");
    html += selectField("account", "Account", accountOptions(record?.account), record?.account || "", true);
    html += field("notes", "Notes", record?.notes || "", "text");
  } else if (kind === "repayment") {
    const debt = data.debts.find(item => item.id === extra.debtId);
    const remaining = debt ? amount(debt.amount) - debtPaid(debt) : 0;
    html += `<p class="full">${debt?.kind === "borrow" ? "Repay" : "Record repayment from"} ${escapeHtml(debt?.person || "")}. Remaining: <strong>${money(remaining)}</strong></p><input type="hidden" name="debtId" value="${escapeHtml(extra.debtId || "")}">`;
    html += field("amount", "Amount", "", "number", true, `min="0.01" max="${Math.max(0, remaining)}" step="0.01"`);
    html += field("date", "Date", today(), "date", true);
  } else if (kind === "budget") {
    const b = budgetFor();
    html += `<input type="hidden" name="month" value="${activeMonth()}">`;
    html += field("total", "Monthly budget", b.total, "number", true, 'min="0" step="0.01"');
    html += field("needs", "Needs allocation", b.needs, "number", true, 'min="0" step="0.01"');
    html += field("wants", "Wants allocation", b.wants, "number", true, 'min="0" step="0.01"');
    html += field("savings", "Savings allocation", b.savings, "number", true, 'min="0" step="0.01"');
  } else if (kind === "categoryBudget") {
    const b = budgetFor();
    html += selectField("category", "Category", categories("expense").map(c => ({ value: c, label: c })), extra.category || categories("expense")[0], true);
    html += field("amount", "Monthly limit", b.categories?.[extra.category] || "", "number", true, 'min="0" step="0.01"');
  } else if (kind === "payday") {
    html += field("salary", "Monthly salary", data.payday.salary, "number", true, 'min="0" step="0.01"');
    html += field("day", "Payday (day of month)", data.payday.day, "number", true, 'min="1" max="31" step="1"');
  } else if (kind === "daily") {
    const date = extra.date || today();
    html += `<input type="hidden" name="date" value="${date}">`;
    html += field("opening", "Opening balance", data.daily[date]?.opening || 0, "number", true, 'min="0" step="0.01"');
    html += `<label class="full">Notes<textarea name="notes" rows="3">${escapeHtml(data.daily[date]?.notes || "")}</textarea></label>`;
  } else if (kind === "recurring") {
    html += selectField("type", "Type", [{ value: "income", label: "Income" }, { value: "expense", label: "Expense" }], record?.type || "expense", true);
    html += field("description", "Description", record?.description || "", "text", true);
    html += field("amount", "Amount", record?.amount || "", "number", true, 'min="0.01" step="0.01"');
    html += field("frequency", "Frequency", record?.frequency || "Monthly", "text", true, 'list="frequencyOptions"');
    html += `<datalist id="frequencyOptions"><option>Daily</option><option>Weekly</option><option>Monthly</option><option>Yearly</option></datalist>`;
    html += field("startDate", "Start date", record?.startDate || today(), "date", true);
    html += field("endDate", "End date (optional)", record?.endDate || "", "date");
    html += selectField("account", "Account", accountOptions(record?.account), record?.account || "", false);
  } else if (kind === "category") {
    html += field("name", "Category name", "", "text", true);
    html += selectField("type", "Category type", [{ value: "expense", label: "Expense" }, { value: "income", label: "Income" }], "expense", true);
  }
  html += "</div></form>";
  modalBody.innerHTML = html;
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
  modal.querySelector("input:not([type=hidden]), select, textarea")?.focus();
}
function closeEditor() {
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
  modalBody.innerHTML = "";
  editing = null;
}
function saveEditor(event) {
  event.preventDefault();
  if (!editing) return;
  const form = event.target;
  const values = Object.fromEntries(new FormData(form).entries());
  const { kind, id, extra } = editing;
  const existing = (collection) => collection.find(item => item.id === id);
  if (kind === "account") {
    const account = { id: id || uid(), name: values.name.trim(), type: values.type, openingBalance: amount(values.openingBalance) };
    if (id) Object.assign(existing(data.accounts), account); else data.accounts.push(account);
  } else if (kind === "transaction") {
    const transaction = { id: id || uid(), type: values.type, amount: amount(values.amount), date: values.date, account: values.account, toAccount: values.toAccount || "", category: values.category.trim(), description: values.description.trim(), classification: values.classification || "needs" };
    if (transaction.type === "transfer" && (!transaction.account || !transaction.toAccount || transaction.account === transaction.toAccount)) { toast("Choose two different accounts for the transfer."); return; }
    if (transaction.type === "savings-out" && transaction.amount > totalSavings()) { toast("Withdrawal exceeds your recorded savings."); return; }
    const categoryType = transaction.type === "income" ? "income" : "expense";
    if (!["transfer", "savings-in", "savings-out"].includes(transaction.type) && transaction.category && !categories(categoryType).some(category => category.toLowerCase() === transaction.category.toLowerCase())) {
      data.settings.customCategories[categoryType].push(transaction.category);
    }
    if (id) Object.assign(existing(data.transactions), transaction); else data.transactions.push(transaction);
  } else if (kind === "goal") {
    const goal = { id: id || uid(), name: values.name.trim(), target: amount(values.target), date: values.date, color: "#2f8064" };
    if (id) Object.assign(existing(data.goals), goal); else data.goals.push(goal);
  } else if (kind === "goalMove") {
    const goal = data.goals.find(item => item.id === values.goalId);
    if (!goal) { toast("Savings goal not found."); return; }
    const value = amount(values.amount);
    if (values.direction === "withdraw" && value > goalSaved(goal.id)) { toast("Withdrawal exceeds the saved goal amount."); return; }
    data.transactions.push({ id: uid(), type: values.direction === "deposit" ? "savings-in" : "savings-out", amount: value, date: values.date, account: "", goalId: goal.id, category: "Savings goal", description: values.description || `${values.direction === "deposit" ? "Deposit to" : "Withdrawal from"} ${goal.name}` });
  } else if (kind === "reminder") {
    const reminder = { id: id || uid(), title: values.title.trim(), date: values.date, amount: amount(values.amount), type: values.type.trim(), notes: values.notes.trim(), done: id ? existing(data.reminders).done : false };
    if (id) Object.assign(existing(data.reminders), reminder); else data.reminders.push(reminder);
  } else if (kind === "expectedIncome") {
    const expected = { id: id || uid(), description: values.description.trim(), amount: amount(values.amount), date: values.date, account: values.account, received: id ? existing(data.expectedIncome).received : false };
    if (id) Object.assign(existing(data.expectedIncome), expected); else data.expectedIncome.push(expected);
  } else if (kind === "debt") {
    const debt = { id: id || uid(), kind: values.kind, person: values.person.trim(), amount: amount(values.amount), date: values.date, dueDate: values.dueDate, account: values.account, notes: values.notes.trim() };
    if (id) {
      Object.assign(existing(data.debts), debt);
      const base = data.transactions.find(t => t.debtId === id && (t.type === "borrow" || t.type === "lend"));
      if (base) Object.assign(base, { type: debt.kind, amount: debt.amount, date: debt.date, account: debt.account, description: `${debt.kind === "borrow" ? "Borrowed from" : "Lent to"} ${debt.person}` });
    } else {
      data.debts.push(debt);
      data.transactions.push({ id: uid(), debtId: debt.id, type: debt.kind, amount: debt.amount, date: debt.date, account: debt.account, category: debt.kind === "borrow" ? "Borrowing" : "Lending", description: `${debt.kind === "borrow" ? "Borrowed from" : "Lent to"} ${debt.person}` });
    }
  } else if (kind === "repayment") {
    const debt = data.debts.find(item => item.id === values.debtId);
    const value = amount(values.amount);
    if (!debt || value > amount(debt.amount) - debtPaid(debt)) { toast("Repayment exceeds the outstanding amount."); return; }
    data.transactions.push({ id: uid(), debtId: debt.id, type: debt.kind === "borrow" ? "borrow repayment" : "lending repayment", amount: value, date: values.date, account: debt.account, category: "Repayment", description: `${debt.kind === "borrow" ? "Repayment to" : "Repayment from"} ${debt.person}` });
  } else if (kind === "budget") {
    if (amount(values.needs) + amount(values.wants) + amount(values.savings) > amount(values.total)) { toast("Needs, wants, and savings allocations exceed the monthly budget."); return; }
    data.budgets[values.month] = { ...budgetFor(values.month), total: amount(values.total), needs: amount(values.needs), wants: amount(values.wants), savings: amount(values.savings) };
  } else if (kind === "categoryBudget") {
    const b = budgetFor();
    b.categories = { ...(b.categories || {}), [values.category]: amount(values.amount) };
    data.budgets[activeMonth()] = b;
  } else if (kind === "payday") {
    data.payday = { salary: amount(values.salary), day: Math.min(31, Math.max(1, Math.floor(amount(values.day)))) };
  } else if (kind === "daily") {
    data.daily[values.date] = { opening: amount(values.opening), notes: values.notes.trim() };
  } else if (kind === "recurring") {
    const schedule = { id: id || uid(), type: values.type, description: values.description.trim(), amount: amount(values.amount), frequency: values.frequency, startDate: values.startDate, endDate: values.endDate, account: values.account };
    if (id) Object.assign(existing(data.recurring), schedule); else data.recurring.push(schedule);
  } else if (kind === "category") {
    const list = data.settings.customCategories[values.type];
    if (categories(values.type).some(item => item.toLowerCase() === values.name.trim().toLowerCase())) { toast("That category already exists."); return; }
    list.push(values.name.trim());
  }
  const ok = persist();
  if (!ok) return;
  const savedKind = kind;
  closeEditor();
  renderView();
  toast(`${savedKind === "goalMove" ? "Savings" : savedKind[0].toUpperCase() + savedKind.slice(1)} saved.`);
}

function deleteRecord(kind, id) {
  const configs = {
    account: ["accounts", "account"],
    transaction: ["transactions", "transaction"],
    goal: ["goals", "goal"],
    reminder: ["reminders", "reminder"],
    debt: ["debts", "debt"],
    recurring: ["recurring", "schedule"],
    expectedIncome: ["expectedIncome", "expected income"]
  };
  if (kind === "category") {
    const [type, name] = id.split("|");
    data.settings.customCategories[type] = data.settings.customCategories[type].filter(category => category !== name);
  } else {
    const [collection, noun] = configs[kind] || [];
    if (!collection) return;
    if (kind === "account" && data.transactions.some(t => t.account === id || t.toAccount === id)) { toast("This account has transactions. Keep it or move its history first."); return; }
    const found = data[collection].find(item => item.id === id);
    if (!found) return;
    if (!confirm(`Delete this ${noun}? This cannot be undone.`)) return;
    data[collection] = data[collection].filter(item => item.id !== id);
    if (kind === "debt") data.transactions = data.transactions.filter(t => t.debtId !== id);
    if (kind === "goal") data.transactions = data.transactions.filter(t => t.goalId !== id);
  }
  if (persist()) { renderView(); toast("Deleted."); }
}

function completeReminder(id, done) {
  const reminder = data.reminders.find(item => item.id === id);
  if (!reminder) return;
  reminder.done = done;
  if (persist()) renderView();
}
function receiveExpectedIncome(id) {
  const expected = data.expectedIncome.find(item => item.id === id);
  if (!expected || expected.received) return;
  data.transactions.push({ id: uid(), type: "income", expectedIncomeId: id, amount: amount(expected.amount), date: today(), account: expected.account, category: "Other", description: expected.description });
  expected.received = true;
  if (persist()) { renderView(); toast("Income marked as received."); }
}
function recordRecurring(id) {
  const schedule = data.recurring.find(item => item.id === id);
  if (!schedule) return;
  if (!schedule.account && data.accounts.length) { toast("Edit this schedule to choose an account first."); return; }
  data.transactions.push({ id: uid(), type: schedule.type, amount: amount(schedule.amount), date: today(), account: schedule.account, category: schedule.type === "income" ? "Other income" : "Other", description: schedule.description });
  if (persist()) { renderView(); toast("Recurring entry recorded manually."); }
}
function exportCSV() {
  const rows = [["Date", "Type", "Description", "Category", "Account", "Amount"], ...latestTransactions().map(t => [t.date, t.type, t.description, t.category, getAccount(t.account)?.name || "", t.amount])];
  const csv = rows.map(row => row.map(value => `"${String(value ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  downloadBlob(csv, "prudo-transactions.csv", "text/csv;charset=utf-8");
}
function downloadBlob(content, filename, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function downloadBackup() {
  data.settings.lastBackup = today();
  if (!persist()) return;
  downloadBlob(JSON.stringify(data, null, 2), "prudo-backup.json", "application/json");
  renderView();
  toast("Backup downloaded.");
}
async function restoreBackup(file) {
  try {
    const parsed = JSON.parse(await file.text());
    const required = ["accounts", "transactions", "goals", "reminders"];
    if (!parsed || required.some(key => !Array.isArray(parsed[key]))) throw new Error("Backup is missing required PRUDO data.");
    for (const key of ["debts", "recurring", "expectedIncome"]) {
      if (parsed[key] !== undefined && !Array.isArray(parsed[key])) throw new Error(`Backup contains invalid ${key} data.`);
    }
    const current = data;
    const defaults = emptyData();
    const restoredSettings = parsed.settings && typeof parsed.settings === "object" ? parsed.settings : {};
    data = {
      ...defaults, ...parsed,
      accounts: parsed.accounts.map(account => ({ ...account, openingBalance: amount(account.openingBalance ?? account.balance) })),
      debts: parsed.debts || [],
      recurring: parsed.recurring || [],
      expectedIncome: parsed.expectedIncome || [],
      budgets: parsed.budgets && typeof parsed.budgets === "object" ? parsed.budgets : {},
      daily: parsed.daily && typeof parsed.daily === "object" ? parsed.daily : {},
      payday: { ...defaults.payday, ...(parsed.payday || {}) },
      settings: { ...defaults.settings, ...restoredSettings, customCategories: { ...defaults.settings.customCategories, ...(restoredSettings.customCategories && typeof restoredSettings.customCategories === "object" ? restoredSettings.customCategories : {}) } }
    };
    if (!persist()) { data = current; return; }
    applyTheme();
    setView(activeView);
    toast("Backup restored.");
  } catch (error) {
    console.error("PRUDO backup restore failed.", error);
    toast(`Restore failed: ${error.message}`);
  }
}
function clearAllData() {
  if (!confirm("Clear all PRUDO financial data? This cannot be undone.")) return;
  const settings = data.settings;
  data = emptyData();
  data.settings = { ...data.settings, currency: settings.currency, theme: settings.theme, dateFormat: settings.dateFormat, month: settings.month };
  if (persist()) { applyTheme(); renderView(); toast("Financial data cleared."); }
}
function applyTheme() { document.body.classList.toggle("dark", data.settings.theme === "dark"); }

function handleAction(button) {
  const { action, id, type, date } = button.dataset;
  if (action === "new-account") showEditor("account");
  else if (action === "edit-account") showEditor("account", id);
  else if (action === "delete-account") deleteRecord("account", id);
  else if (action === "account-history") { selectedAccountFilter = id; setView("transactions"); }
  else if (action === "new-transaction") showEditor("transaction", "", { type });
  else if (action === "edit-transaction") showEditor("transaction", id);
  else if (action === "delete-transaction") deleteRecord("transaction", id);
  else if (action === "new-goal") showEditor("goal");
  else if (action === "edit-goal") showEditor("goal", id);
  else if (action === "delete-goal") deleteRecord("goal", id);
  else if (action === "goal-deposit" || action === "goal-withdraw") showEditor("goalMove", "", { goalId: id, direction: action === "goal-deposit" ? "deposit" : "withdraw" });
  else if (action === "new-savings") showEditor("transaction", "", { type: "savings-in" });
  else if (action === "new-reminder") showEditor("reminder");
  else if (action === "edit-reminder") showEditor("reminder", id);
  else if (action === "delete-reminder") deleteRecord("reminder", id);
  else if (action === "complete-reminder") completeReminder(id, true);
  else if (action === "undo-reminder") completeReminder(id, false);
  else if (action === "new-debt") showEditor("debt");
  else if (action === "edit-debt") showEditor("debt", id);
  else if (action === "delete-debt") deleteRecord("debt", id);
  else if (action === "repay-debt") showEditor("repayment", "", { debtId: id });
  else if (action === "edit-budget") showEditor("budget");
  else if (action === "new-category-budget") showEditor("categoryBudget");
  else if (action === "edit-payday") showEditor("payday");
  else if (action === "record-salary") {
    if (!data.accounts.length) { toast("Add an account before recording salary."); setView("accounts"); return; }
    showEditor("transaction", "", { type: "income", category: "Salary" });
  } else if (action === "new-expected-income") showEditor("expectedIncome");
  else if (action === "edit-expected-income") showEditor("expectedIncome", id);
  else if (action === "delete-expected-income") deleteRecord("expectedIncome", id);
  else if (action === "receive-expected-income") receiveExpectedIncome(id);
  else if (action === "edit-day") showEditor("daily", "", { date });
  else if (action === "new-recurring") showEditor("recurring");
  else if (action === "edit-recurring") showEditor("recurring", id);
  else if (action === "record-recurring") recordRecurring(id);
  else if (action === "delete-recurring") deleteRecord("recurring", id);
  else if (action === "new-category") showEditor("category");
  else if (action === "delete-category") deleteRecord("category", id);
  else if (action === "toggle-theme") {
    data.settings.theme = data.settings.theme === "dark" ? "light" : "dark";
    if (persist()) { applyTheme(); renderView(); }
  } else if (action === "backup") downloadBackup();
  else if (action === "clear-data") clearAllData();
  else if (action === "export-csv") exportCSV();
  else if (action === "select-day") { selectedCalendarDate = date; renderView(); }
  else if (action === "calendar-shift") {
    data.settings.month = calendarMonthShift(activeMonth(), Number(button.dataset.shift));
    persist(); renderView();
  } else if (action === "view") setView(id);
}

app.addEventListener("click", event => {
  const action = event.target.closest("[data-action]");
  const view = event.target.closest("[data-view]");
  if (action) handleAction(action);
  else if (view) setView(view.dataset.view);
});
app.addEventListener("change", event => {
  if (event.target.id === "dailyDate") { data.settings.selectedDay = event.target.value; persist(); renderView(); }
  else if (event.target.id === "budgetMonth") { data.settings.month = event.target.value; if (persist()) renderView(); }
  else if (event.target.id === "currencySetting") { data.settings.currency = event.target.value; if (persist()) renderView(); }
  else if (event.target.id === "dateFormatSetting") { data.settings.dateFormat = event.target.value; if (persist()) renderView(); }
  else if (event.target.id === "restoreFile" && event.target.files?.[0]) restoreBackup(event.target.files[0]);
  else if (event.target.id === "transactionTypeFilter" || event.target.id === "transactionAccountFilter" || event.target.id === "transactionMonthFilter") {
    if (event.target.id === "transactionAccountFilter") selectedAccountFilter = event.target.value;
    filterTransactionRows();
  }
});
app.addEventListener("input", event => {
  if (event.target.id === "transactionSearch") filterTransactionRows();
});
function filterTransactionRows() {
  if (activeView !== "transactions") return;
  const search = (document.getElementById("transactionSearch")?.value || "").trim().toLowerCase();
  const type = document.getElementById("transactionTypeFilter")?.value || "";
  const account = document.getElementById("transactionAccountFilter")?.value || "";
  const month = document.getElementById("transactionMonthFilter")?.value || "";
  const filtered = latestTransactions(data.transactions.filter(t =>
    (!type || t.type === type) &&
    (!account || t.account === account || t.toAccount === account) &&
    (!month || inMonth(t, month)) &&
    (!search || `${t.description} ${t.category} ${t.type}`.toLowerCase().includes(search))
  ));
  const container = document.getElementById("transactionRows");
  if (container) container.innerHTML = transactionTable(filtered);
}
app.addEventListener("submit", event => {
  if (event.target.id === "editorForm") saveEditor(event);
});
document.getElementById("quickAdd").addEventListener("click", () => showEditor("transaction", "", { type: "expense" }));
document.getElementById("aboutButton").addEventListener("click", () => setView("about"));
document.getElementById("closeModal").addEventListener("click", closeEditor);
document.getElementById("cancelModal").addEventListener("click", closeEditor);
modal.addEventListener("click", event => { if (event.target === modal) closeEditor(); });
modal.addEventListener("submit", event => { if (event.target.id === "editorForm") saveEditor(event); });
modal.addEventListener("change", event => {
  if (event.target.name === "type" && editing?.kind === "transaction") {
    const destination = document.getElementById("destinationField");
    const account = modal.querySelector('[name="account"]');
    const toAccount = modal.querySelector('[name="toAccount"]');
    const isTransfer = event.target.value === "transfer";
    if (destination) destination.style.display = isTransfer ? "block" : "none";
    if (account) account.closest("label").firstChild.textContent = isTransfer ? "From account" : "Account";
    if (toAccount) toAccount.required = isTransfer;
  }
});
document.getElementById("menuBtn").addEventListener("click", () => {
  document.getElementById("sidebar").classList.add("open");
  document.getElementById("drawerBackdrop").classList.add("open");
});
function closeDrawer() {
  document.getElementById("sidebar").classList.remove("open");
  document.getElementById("drawerBackdrop").classList.remove("open");
}
document.getElementById("drawerBackdrop").addEventListener("click", closeDrawer);
document.getElementById("sidebar").addEventListener("click", event => {
  const item = event.target.closest("[data-view]");
  if (item) setView(item.dataset.view);
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape") { closeDrawer(); closeEditor(); }
});
document.getElementById("bottomNav").innerHTML = [
  ["dashboard", "⌂", "Home"], ["accounts", "▦", "Accounts"], ["expenses", "↘", "Expenses"], ["transactions", "≡", "Activity"], ["settings", "⚙", "Settings"]
].map(([view, icon, label]) => `<button class="${view === "dashboard" ? "active" : ""}" data-bottom="${view}"><span>${icon}</span>${label}</button>`).join("");
document.getElementById("bottomNav").addEventListener("click", event => {
  const button = event.target.closest("[data-bottom]");
  if (button) setView(button.dataset.bottom);
});
document.getElementById("monthPicker").addEventListener("click", () => setView("calendar"));
document.querySelector(".notification").addEventListener("click", () => setView("reminders"));

applyTheme();
renderView();
window.setTimeout(() => {
  const splashScreen = document.getElementById("splashScreen");
  splashScreen.classList.add("is-hidden");
  splashScreen.setAttribute("aria-hidden", "true");
}, 4000);
