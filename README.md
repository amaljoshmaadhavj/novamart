# NovaMart Store Console

A locally hosted, full-stack retail POS billing and analytics platform built with **FastAPI** and **React + Vite + Tailwind CSS**, backed by serverless **AWS** real-time streaming and batch ETL pipelines in **`ap-south-1`**.

---

## 1. Project Overview

**NovaMart Store Console** combines a modern, light-themed Point of Sale checkout interface with live streaming analytics, Gold-layer warehouse reporting, on-demand batch pipeline orchestration, and an AI natural-language-to-SQL assistant.

- **Backend**: FastAPI on `http://127.0.0.1:8000` (Amazon Redshift Data API, Amazon Data Firehose, AWS Step Functions, OpenRouter dual-key free-model fallback)
- **Frontend**: React + Vite + Tailwind CSS + Lucide Icons + Recharts on `http://127.0.0.1:5173`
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
    UI["Pipeline Control UI\n(Manual Trigger / Status)"] --> SFN["AWS Step Functions\n(novamart-batch-pipeline)"]
    SFN --> G1["AWS Glue Job 1\nnovamart_bronze_to_silver"]
    G1 --> G2["AWS Glue Job 2\nnovamart_silver_to_gold"]
    G2 --> G3["AWS Glue Job 3\nnovamart_gold_to_redshift"]
    G3 --> RS["Amazon Redshift Serverless\n(novamart-wg-v2 • dev.novamart)\n• gold_dim_product\n• gold_dim_customer\n• gold_dim_date\n• gold_fact_sales\n• gold_fact_inventory"]
```

---

## 3. Key Features

- **Point of Sale (POS)**:
  - Live product catalog loaded from `novamart.gold_dim_product` with 60-second in-memory caching, search, category pills, and brand/category filters.
  - Active Order panel with store/customer selectors, payment mode selection (**UPI**, **Card**, **Cash**), quantity steppers, and per-line discount percentages.
  - Authoritative server-side `Decimal` calculation for subtotal, product discount, taxable amount, GST, round-off, and grand total.
  - Local draft save/restore, printable GST tax invoice modal, and **Amazon Data Firehose `RecordId`** confirmation upon streaming.
- **Real-Time Stream Analytics**:
  - **Stream Dashboard**: Live Revenue, Total Live Bills, Avg Bill Value, Total GST Collected, Payment Mode split donut chart, Hourly Bill Revenue area chart, Top 5 Live Selling Products bar chart, and recent streamed bills.
  - **Live Bills**: Searchable, filterable, paginated table of streamed transactions with line-item drill-down modal and CSV export.
- **Batch Warehouse Analytics**:
  - **Batch Dashboard**: Dynamic Gold-layer warehouse KPIs, detected table status chips, category sales chart, inventory health overview, and daily sales trend.
  - **Inventory**: Searchable, status-filterable (`In Stock`, `Low Stock`, `Out of Stock`) ledger with pagination and CSV export.
  - **Sales History**: Unified searchable ledger with a **Batch Warehouse / Live Stream** source toggle, payment filters, pagination, and CSV export.
- **Pipeline Control**:
  - Visual 3-step tracker (`BronzeToSilver` → `SilverToGold` → `GoldToRedshift`) linked to `novamart-batch-pipeline`.
  - On-demand **Start Batch Pipeline** trigger and clickable execution history table (no auto-execution on startup).
- **Floating AI Chat Widget**:
  - Available bottom-right on every page with scope selector (`All Data`, `Stream`, `Batch`) and quick prompt chips.
  - Converts natural-language questions into a **single read-only `SELECT`/`WITH` Redshift SQL query**, runs strict Python safety validation, executes via the Redshift Data API, and summarizes results in plain English.
  - Automatic **dual OpenRouter API key fallback** (`OPENROUTER_API_KEY_1` → `OPENROUTER_API_KEY_2`) on rate-limit, quota, auth, or server errors.
  - Locked to **100% free models only** (`openrouter/free` or model IDs ending in `:free`); displays expandable SQL preview, compact result table, key slot used, and resolved free model badge.

---

## 4. Project Structure

```text
novamart/
├── .gitignore
├── README.md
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
    └── src/
        ├── App.jsx
        ├── api.js
        ├── index.css
        ├── main.jsx
        ├── components/
        │   ├── Sidebar.jsx
        │   ├── TopBar.jsx
        │   └── FloatingAIChat.jsx
        └── pages/
            ├── POSBilling.jsx
            ├── StreamDashboard.jsx
            ├── BatchDashboard.jsx
            ├── Inventory.jsx
            ├── SalesHistory.jsx
            └── PipelineControl.jsx
```

---

## 5. AWS Prerequisites & IAM Setup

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
- **AWS Step Functions**:
  - `states:StartExecution`
  - `states:ListExecutions`
  - `states:DescribeExecution`
  - `states:GetExecutionHistory`

---

## 6. Environment Variables (`backend/.env`)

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

## 7. Local Setup & Run Commands (Windows PowerShell)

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

## 8. Cost-Safety Notes

- **Serverless, Pay-Per-Use**: Redshift Serverless, Firehose, S3, SQS, Lambda, Glue, and Step Functions incur charges only when invoked or storing data.
- **No Background Auto-Polling**: The UI never runs background polling loops against Redshift or Step Functions. Data queries execute only on page load, explicit **Refresh** clicks, or user checkout/chat actions.
- **Catalog & Schema Caching**: The FastAPI backend caches product catalog reads for 60 seconds and schema metadata for 300 seconds in memory to minimize RPU usage.
- **Redshift Serverless Usage Cap**: Redshift Serverless is configured with a **5 RPU-hour daily usage limit** to prevent runaway compute charges.
- **Clean Shutdown**: Stop both local servers cleanly by pressing `Ctrl + C` in the backend and frontend PowerShell terminals.

---

## 9. Known Status / Roadmap

- **Verified End-to-End**: Real-time POS billing → Firehose (`novamart-pos-stream`) → S3 → SQS → Lambda (`novamart-pos-loader`) → Redshift (`pos_bills` / `pos_bill_items`) streaming flow is verified end-to-end.
- **Planned Refinements**:
  - Fine-tune Batch Dashboard revenue column mapping against all variants of `gold_fact_sales`.
  - Refine bottom-right floating AI chat button spacing on smaller viewports so it never overlaps compact checkout controls.

---

<p align="center">
  Made with ❤️ by <strong>Amaljosh Maadhav J</strong>
</p>
