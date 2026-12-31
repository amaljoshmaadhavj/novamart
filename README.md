# NovaMart Store Console

A locally hosted, full-stack retail POS billing and analytics platform built with **FastAPI** and **React + Vite + Tailwind CSS**, backed by serverless **AWS** real-time streaming and batch ETL pipelines in **`ap-south-1`**.

---

## 1. Project Overview

### What is NovaMart?

**NovaMart Store Console** is an end-to-end retail store operations platform designed for a modern Indian supermarket/retail chain. It bridges the gap between **fast front-counter checkout** and **live business intelligence** inside a single, clean web console.

**The business problem it solves:** In traditional retail setups, billing counters and analytics systems live in separate silos—cashiers need instant, GST-accurate billing while managers wait hours or days for spreadsheets and warehouse reports. NovaMart keeps checkout fast and accurate at the counter, streams every completed bill into cloud analytics within seconds, unifies live operations with historical warehouse performance, and lets managers ask plain-English business questions through a built-in AI assistant—all with strict serverless cost controls.

### Who Uses It? (Store Roles)

| Role | What They Do in the Console |
| --- | --- |
| **Cashier** | Runs front-counter billing (**Point of Sale**), applies discounts, adds walk-in customers, collects UPI/Card/Cash payments, prints GST invoices, and reviews **Recent Transactions**. |
| **Store Manager** | Everything a Cashier does, plus tracks live revenue/GST (**Live Overview** & **Z-Report**), analyzes store/category trends (**Sales Analytics**), checks stock levels (**Inventory**), reviews **Order History**, and queries the **AI Analyst**. |
| **Admin** | Full console access across all pages, including triggering, monitoring, and stopping scheduled ETL warehouse syncs in **Data Sync**. |

> The logged-in user profile card (initials, name, and role badge) sits cleanly at the **bottom-left of the sidebar** right above **Sign Out**.

### Technical Stack

- **Backend**: FastAPI on `http://127.0.0.1:8000` (Amazon Redshift Data API, Amazon Data Firehose, AWS Step Functions, best-effort AWS Glue stop, OpenRouter dual-key free-model fallback)
- **Frontend**: React + Vite + Tailwind CSS + Lucide Icons + Recharts + `react-router-dom` on `http://127.0.0.1:5173`
- **URL Routing**: Real client-side routes via `react-router-dom` — `/login`, `/pos`, `/live-overview`, `/transactions`, `/sales-analytics`, `/inventory`, `/orders`, and `/data-sync` (with role-based route protection)
- **Deployment Model**: Runs completely locally (no EC2, no VPC management, no hardcoded DB passwords) while connecting securely to serverless AWS resources in **`ap-south-1`**.

---

## 2. Architecture Diagrams

### Real-Time POS Streaming Pipeline

```mermaid
flowchart LR
    A["React POS Billing\n(127.0.0.1:5173)"] --> B["FastAPI Backend\n(127.0.0.1:8000)\nGST, Discount, Round-off,\nUUID event_id"]
    B --> C["Amazon Data Firehose\n(novamart-pos-stream)"]
    C --> D["Amazon S3\n(amal-novamart/gold/pos_stream/)"]
    D --> E["S3 Event Notification"]
    E --> F["Amazon SQS\n(novamart-pos-loader-queue)"]
    F --> G["AWS Lambda\n(novamart-pos-loader, Python 3.12)\nIdempotent DELETE before INSERT"]
    G --> H["Amazon Redshift Serverless\n(novamart-wg-v2)\ndev.novamart.pos_bills\ndev.novamart.pos_bill_items"]
```

### Batch ETL Pipeline

```mermaid
flowchart LR
    UI["Data Sync UI\n(Manual Trigger / Status)"] --> SFN["AWS Step Functions\n(novamart-batch-pipeline)"]
    SFN --> G1["AWS Glue Job 1\nnovamart_bronze_to_silver"]
    G1 --> G2["AWS Glue Job 2\nnovamart_silver_to_gold"]
    G2 --> G3["AWS Glue Job 3\nnovamart_gold_to_redshift"]
    G3 --> RS["Amazon Redshift Serverless\n(novamart-wg-v2 • dev.novamart)\n• gold_dim_product\n• gold_dim_customer\n• gold_dim_date\n• gold_fact_sales\n• gold_fact_inventory"]
```

---

## 3. Screenshots Gallery

A complete visual walkthrough of the NovaMart Store Console in user-journey order.

### 1. Role-Based Login (`/login`)
Auto-fill demo credentials for **Admin**, **Manager**, and **Cashier** roles alongside Sign Up support.

![Role-Based Login](./images/login.png)

### 2. Point of Sale (`/pos`)
28 real retail products, **Low Stock** / **Out of Stock** badges, barcode/SKU quick-add (`F2`), `F9` checkout shortcut, Hold Cart drafts, and `+` Walk-in Customer quick-add.

![Point of Sale Checkout](./images/pos-checkout.png)

### 3. Printable GST Tax Invoice
Thermal 80mm-style receipt modal with itemized GST breakdown, **CGST/SGST split**, and **Amazon Data Firehose `RecordId`**.

![Printable GST Tax Invoice](./images/gst-receipt.png)

### 4. Live Overview (`/live-overview`)
Real-time revenue, order count, GST collected, hourly revenue trend, payment mode split, and top-selling products.

![Live Overview Dashboard](./images/live-overview.png)

### 5. Daily Closing / Z-Report
End-of-day summary modal with **Cash / UPI / Card** breakdown, **CGST/SGST split**, **CSV export**, and print view.

![Daily Closing Z-Report](./images/z-report.png)

### 6. Sales Analytics (`/sales-analytics`)
**Store filter** dropdown, Gold-layer KPIs, Category Sales Performance, Inventory Health, and Daily Revenue Trend.

![Sales Analytics Dashboard](./images/sales-analytics.png)

### 7. Inventory (`/inventory`)
**In Stock / Low Stock / Out of Stock** summary counts and searchable, filterable stock ledger.

![Inventory Ledger](./images/inventory.png)

### 8. Order History (`/orders`)
**Historical / Live** source toggle, readable formatted dates, `%` discounts, and clean payment mode pills.

![Order History](./images/order-history.png)

### 9. Data Sync (`/data-sync`)
3-step Step Functions progress tracker (`BronzeToSilver` → `SilverToGold` → `GoldToRedshift`), **Execution History**, **Stop Sync**, and duplicate-run guard.

![Data Sync and Pipeline Control](./images/data-sync.png)

### 10. Floating AI Analyst Drawer
Markdown formatting, **Copy SQL**, **Clear Chat**, `sessionStorage` history, pre-LLM read-only guard, and OpenRouter free-model/key badges.

![Floating AI Analyst Drawer](./images/ai-chat.png)

---

## 4. Key Features

- **Role-Based Login & Sign Up (Demo Auth)**:
  - Client-side Login and Sign Up flow stored locally in `localStorage` (`novamart_mock_users` / `novamart_session`) with no database or backend auth endpoints.
  - Supports **Cashier**, **Store Manager**, and **Admin** roles with **Quick Demo Login** buttons that auto-fill credentials (requiring **Sign In to Console**), `react-router-dom` route guards, role-filtered sidebar navigation, **bottom-left profile card** above **Sign Out**.
- **Point of Sale (`/pos`)**:
  - **28 real retail products** from `novamart.gold_dim_product` sorted naturally (alphabetically), joined with latest snapshot stock levels from `novamart.gold_fact_inventory` (5-minute backend caching + instant `sessionStorage` hydration).
  - **Barcode / SKU Quick-Add**: Press `Enter` in the product search bar on an exact `product_key`, exact SKU, or single filtered match to instantly add 1 unit (with inline added/out-of-stock toast, zero backend calls).
  - **Keyboard Shortcuts**: `F2` focuses/selects the product/barcode search bar; `F9` triggers **Bill & Print** when the cart has items (ignored when modals are open).
  - **Walk-in Customer Quick-Add**: Compact `+` button next to the Customer dropdown saves walk-in customers (`Name`, optional `Phone`) to `localStorage` (`novamart_custom_customers`), merges them into the dropdown, and prints them on receipts.
  - **Low Stock / Out of Stock Badges**: Store-aware `Low • X left` amber badge and red `Out of Stock` badge (dimmed card, disabled `+` button) with zero extra queries when switching stores.
  - **Save Draft / Hold Cart**: Hold multiple carts locally in `localStorage` (`novamart_pos_drafts`), clear the active counter for the next customer, and browse/resume/delete held orders from the **Drafts (N)** modal.
  - Active Order panel with store/customer selectors, payment mode selection (**UPI**, **Card**, **Cash**), quantity steppers, and per-line discount percentages—sized to keep **Save Draft**, **Bill & Payment**, and **Bill & Print** always visible without clipping.
  - Authoritative server-side `Decimal` calculation for subtotal, product discount, taxable amount, GST, round-off, and grand total.
  - Reusable **80mm-style Printable Thermal GST Tax Invoice** (`ReceiptModal.jsx`) with itemized Product/Qty/Rate/Disc/GST%/Amount columns, **CGST & SGST (50/50) split**, Round Off, Grand Total, NovaMart logo, `@media print` layout, and **Amazon Data Firehose `RecordId` / `Event ID`**.
- **Live Operations (`/live-overview`, `/transactions`)**:
  - **Live Overview** (`/live-overview`): **Live Revenue**, **Live Orders**, **Avg Order Value**, **GST Collected**, **Payment Mode Split** donut chart, **Hourly Revenue Trend** area chart, **Top 5 Selling Products** bar chart, and **Latest Transactions**.
  - **Daily Closing / Z-Report**: Accessible from both **Live Overview** and **Recent Transactions** using already-loaded data (zero extra Redshift queries)—shows Total Bills, Gross/Net Sales, Discounts, **Cash / UPI / Card** breakdown, **CGST/SGST (50/50) split**, **Export CSV** (`novamart-z-report-YYYY-MM-DD.csv`), and thermal **Print Report**.
  - **Recent Transactions** (`/transactions`): Searchable, filterable, paginated table of completed POS orders with **View** opening the printable GST `ReceiptModal` (line items + `Event ID`) and CSV export.
- **Analytics & Catalog (`/sales-analytics`, `/inventory`, `/orders`)**:
  - **Sales Analytics** (`/sales-analytics`): **Store filter** dropdown (client-side filtering via `by_store` grouping inside the cached response), concurrent `ThreadPoolExecutor` Redshift queries, Gold-layer KPIs (**Total Revenue**, **Total Orders**, **Registered Customers**, **Active SKUs**), collapsible **Data Sources** panel, Category Sales Performance chart, Inventory Health donut, and Daily Revenue Trend.
  - **Inventory** (`/inventory`): Searchable, status-filterable (**In Stock**, **Low Stock**, **Out of Stock**) ledger with summary counts, pagination, and CSV export.
  - **Order History** (`/orders`): Unified searchable ledger with a **Historical / Live** source toggle, formatted `order_date_key` dates (`26 Dec 2025`), `%` discounts, clean payment mode pills (`Other` instead of `UNKNOWN`), pagination, and CSV export.
- **System & Data — Data Sync (`/data-sync`)**:
  - Accurate 3-stage progress tracker (`BronzeToSilver` → `SilverToGold` → `GoldToRedshift`) linked to `novamart-batch-pipeline` with graceful fallback when `states:GetExecutionHistory` is unavailable.
  - On-demand **Run Sync Now** trigger with timestamped confirmation toast, duplicate-run guard (disabled as **Sync Running...** while any execution is `RUNNING`), and clickable **Execution History** table.
  - **Stop Sync** button wired to `POST /api/pipeline/stop`: calls AWS Step Functions `stop_execution` and best-effort terminates active AWS Glue runs (`batch_stop_job_run`) with inline confirmation and no background auto-polling.
- **Floating AI Chat Widget**:
  - Available bottom-right after login for **Store Manager** and **Admin** roles with scope selector (`All Data`, `Stream`, `Batch`), quick prompt chips, Markdown rendering (bold, bullet lists, inline code), **Copy SQL / Copied!**, **Clear Chat**, `sessionStorage` chat history (`novamart_ai_chat_history`), thinking indicator, and `Enter` to send (`Shift+Enter` for newline).
  - **Pre-LLM Destructive-Intent Guard**: Blocks write/delete prompts (`DELETE`, `DROP`, `TRUNCATE`, `UPDATE`, `INSERT`, `ALTER`, `GRANT`, `REVOKE`, `"delete all"`, `"wipe"`, etc.) with **0 API calls** before touching OpenRouter or Redshift.
  - **Read-Only SQL Validator**: Allows only a single `SELECT` / `WITH` statement, strips markdown code fences and `<think>` tags, executes via Redshift Data API, and summarizes results in plain English.
  - **Dual OpenRouter Key Fallback**: Automatic empty-response retry and failover (`OPENROUTER_API_KEY_1` → `OPENROUTER_API_KEY_2`), strictly locked to **100% free models** (`openrouter/free` or model IDs ending in `:free`).
- **Performance & Cost Safety**:
  - `sessionStorage` caching across all pages with in-flight request deduplication (no duplicate React StrictMode Redshift queries).
  - **5-minute in-memory TTL cache** in FastAPI bypassed cleanly via `?refresh=true`.
  - Reused boto3 clients with `0.25s` Redshift Data API polling, **no background auto-polling**, and a **5 RPU-hour daily cap** on Redshift Serverless.

---

## 5. Project Structure

```text
novamart/
├── .gitignore
├── README.md
├── images/
│   ├── login.png
│   ├── pos-checkout.png
│   ├── gst-receipt.png
│   ├── live-overview.png
│   ├── z-report.png
│   ├── sales-analytics.png
│   ├── inventory.png
│   ├── order-history.png
│   ├── data-sync.png
│   └── ai-chat.png
├── backend/
│   ├── .env.example
│   ├── requirements.txt
│   └── app/
│       ├── main.py
│       ├── config.py
│       ├── aws_client.py
│       ├── ai_chat.py
│       └── routes/
│           ├── pos.py
│           ├── stream_dashboard.py
│           ├── batch_dashboard.py
│           ├── pipeline.py
│           └── chat.py
└── frontend/
    ├── package.json
    ├── vite.config.js
    ├── tailwind.config.js
    ├── postcss.config.js
    ├── index.html
    ├── public/
    │   └── logo.png
    └── src/
        ├── App.jsx
        ├── api.js
        ├── index.css
        ├── main.jsx
        ├── context/
        │   └── AuthContext.jsx
        ├── components/
        │   ├── Sidebar.jsx
        │   ├── TopBar.jsx
        │   ├── ReceiptModal.jsx
        │   └── FloatingAIChat.jsx
        └── pages/
            ├── AuthPage.jsx
            ├── POSBilling.jsx
            ├── StreamDashboard.jsx
            ├── BatchDashboard.jsx
            ├── Inventory.jsx
            ├── SalesHistory.jsx
            └── PipelineControl.jsx
```

---

## 6. AWS Prerequisites & IAM Setup

### Required AWS Resources (`ap-south-1`)

| Resource Type | Name / Identifier | Purpose |
| --- | --- | --- |
| Amazon Data Firehose | `novamart-pos-stream` | Ingests real-time POS bill JSON records (newline-delimited) |
| Amazon S3 Bucket | `amal-novamart` | Stores streamed POS records (`gold/pos_stream/`) and ETL lake layers |
| Amazon SQS Queue | `novamart-pos-loader-queue` | Buffers S3 event notifications for decoupled loading |
| AWS Lambda (Python 3.12) | `novamart-pos-loader` | Idempotent `DELETE` before `INSERT` loader into Redshift |
| AWS Step Functions | `novamart-batch-pipeline` | Orchestrates the 3 sequential Glue ETL jobs |
| Amazon Redshift Serverless | Workgroup `novamart-wg-v2` (DB `dev`, schema `novamart`) | Serves real-time and Gold batch analytics tables |

### Local IAM Authentication

Authenticate locally using **IAM user access keys** (never AWS root account keys) stored in `backend/.env` or your local AWS CLI profile. Grant only the permissions needed by the console:

- **Redshift Data API**:
  - `redshift-serverless:GetCredentials`
  - `redshift-data:ExecuteStatement`
  - `redshift-data:DescribeStatement`
  - `redshift-data:GetStatementResult`
  - `redshift-data:CancelStatement`
- **Amazon Data Firehose**:
  - `firehose:PutRecord`
  - `firehose:PutRecordBatch`
- **AWS Step Functions & Glue**:
  - `states:StartExecution`
  - `states:StopExecution`
  - `states:ListExecutions`
  - `states:DescribeExecution`
  - `states:GetExecutionHistory` *(optional — stage tracker falls back cleanly to overall execution status if omitted)*
  - `glue:GetJobRuns` and `glue:BatchStopJobRun` *(optional — enables best-effort termination of active Glue runs when clicking **Stop Sync**; handled gracefully with a warning if absent)*

---

## 7. Environment Variables (`backend/.env`)

Copy `backend/.env.example` to `backend/.env` and populate your own values:

```env
AWS_ACCESS_KEY_ID=your_iam_access_key_id
AWS_SECRET_ACCESS_KEY=your_iam_secret_access_key
AWS_REGION=ap-south-1
REDSHIFT_WORKGROUP=novamart-wg-v2
REDSHIFT_DATABASE=dev
REDSHIFT_SCHEMA=novamart
FIREHOSE_STREAM_NAME=novamart-pos-stream
STEP_FUNCTION_ARN=arn:aws:states:ap-south-1:<AWS_ACCOUNT_ID>:stateMachine:novamart-batch-pipeline
OPENROUTER_API_KEY_1=your_first_openrouter_api_key
OPENROUTER_API_KEY_2=your_second_openrouter_api_key
OPENROUTER_MODEL=openrouter/free
FRONTEND_ORIGIN=http://127.0.0.1:5173
```

> **Security Note**: `backend/.env` is ignored by `.gitignore`. Never commit `.env` files, real OpenRouter API keys, AWS secret keys, or hardcoded passwords to GitHub.

> **Free-Model Guarantee**: The backend enforces a strict free-only check on `OPENROUTER_MODEL`, permitting only `openrouter/free` or model IDs ending in `:free`.

---

## 8. Local Setup & Run Commands (Windows PowerShell)

### Backend (`http://127.0.0.1:8000`)

Open a PowerShell terminal in the `novamart` root directory:

```powershell
cd backend
Copy-Item .env.example .env
# Edit backend\.env with your IAM keys and OpenRouter free-tier API keys

python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

- Health check (does not query Redshift): `http://127.0.0.1:8000/api/health`
- Interactive OpenAPI docs: `http://127.0.0.1:8000/docs`

### Frontend (`http://127.0.0.1:5173`)

Open a second PowerShell terminal in the `novamart` root directory:

```powershell
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5173` in your browser.

---

## 9. Cost-Safety Notes

- **Serverless, Pay-Per-Use**: Redshift Serverless, Firehose, S3, SQS, Lambda, Glue, and Step Functions incur charges only when invoked or storing data.
- **No Background Auto-Polling**: The UI never runs background polling loops against Redshift or Step Functions. Data queries execute only on page load, explicit **Refresh** clicks, or user checkout/chat actions.
- **Multi-Layer Caching & Fast Polling**: The FastAPI backend caches read-heavy endpoints (`pos/products`, `pos/meta`, `stream/dashboard`, `stream/bills`, `batch/dashboard`, `batch/inventory`, `batch/sales-history`, `pipeline/status`) in memory for **5 minutes** and schema metadata for **10 minutes**. Boto3 clients are reused across requests with `0.25s` Redshift Data API polling. The frontend also caches GET responses in `sessionStorage` with in-flight request deduplication for instant tab switching; clicking **Refresh** sends `?refresh=true` to bypass both caches.
- **Redshift Serverless Usage Cap**: Redshift Serverless is configured with a **5 RPU-hour daily usage limit** to prevent runaway compute charges.
- **Clean Shutdown**: Stop both local servers cleanly by pressing `Ctrl + C` in the backend and frontend PowerShell terminals.

---

## 10. Status / Roadmap

**Status: Feature-Complete** — both the **real-time streaming pipeline** (`Firehose → S3 → SQS → Lambda → Redshift`) and the **batch ETL pipeline** (`Step Functions → Glue → Redshift`) are verified end-to-end.

- **Completed**:
  - **Real-Time Streaming End-to-End**: Point of Sale billing → Firehose (`novamart-pos-stream`) → S3 (`amal-novamart/gold/pos_stream/`) → SQS (`novamart-pos-loader-queue`) → Lambda (`novamart-pos-loader`) → Redshift (`pos_bills` / `pos_bill_items`) verified end-to-end.
  - **Batch ETL Pipeline End-to-End**: AWS Step Functions (`novamart-batch-pipeline`) orchestrating `novamart_bronze_to_silver` → `novamart_silver_to_gold` → `novamart_gold_to_redshift`, loading 28 real products in `gold_dim_product` and verified metrics across `gold_fact_sales` (`net_amount`, `order_date_key`) and `gold_fact_inventory` (`stock_on_hand`, `snapshot_date_key`).
  - **Polished Retail UI & Branding**: Production-friendly navigation labels (**Point of Sale**, **Live Overview**, **Recent Transactions**, **Sales Analytics**, **Inventory**, **Order History**, **Data Sync**), custom NovaMart logo & favicon, and collapsible **Data Sources** toggle.
  - **Role-Based Auth & Routing**: Client-side Login / Sign Up (`Cashier`, `Store Manager`, `Admin`) with auto-fill demo pills, bottom-left sidebar profile card, `react-router-dom` URL routing (`/login`, `/pos`, `/live-overview`, `/transactions`, `/sales-analytics`, `/inventory`, `/orders`, `/data-sync`), route guards, and AI Chat role gating.
  - **Checkout & Operations**: Multi-draft Hold Cart (`localStorage`), Walk-in Customer quick-add (`+`), Barcode/SKU `Enter`-to-add, `F2`/`F9` keyboard shortcuts, store-aware **Low Stock** / **Out of Stock** badges, reusable 80mm thermal GST `ReceiptModal` (CGST/SGST split & Firehose `RecordId`), and **Z-Report** modal (CSV export + thermal print).
  - **Analytics, Caching & Parallel Queries**: Store filter dropdown (`by_store` grouping) on **Sales Analytics**, `sessionStorage` caching across all pages, request deduplication, 5-minute FastAPI TTL caches (`?refresh=true` bypass), concurrent `ThreadPoolExecutor` Redshift queries, reused boto3 clients, and `0.25s` Redshift Data API polling.
  - **Data Sync Controls & AI Analyst**: 3-stage status tracker with graceful fallback, **Run Sync Now** duplicate-run guard, **Stop Sync** (`stop_execution` + best-effort Glue `batch_stop_job_run`), pre-LLM destructive-intent guard, read-only SQL validator, dual OpenRouter free-model/key fallback, Markdown rendering, **Copy SQL**, **Clear Chat**, and `sessionStorage` chat history.
  - **Documentation & Visuals**: Complete 10-screenshot gallery added under `images/`.
- **Future Enhancements**:
  - Replace mock `localStorage` auth with a production identity provider (e.g., Amazon Cognito or JWT backend auth) if deploying beyond local use.
  - Add date-range filters and multi-store comparison charts on **Sales Analytics**.

---

<p align="center">
  Made with ❤️ by <strong>Amaljosh Maadhav J</strong>
</p>
