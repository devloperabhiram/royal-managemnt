# Grand Royale Palace PMS — System Architecture

## Polyglot Self-Coded Engine Architecture

```mermaid
flowchart TB
    User["User Browser (React 19 + TypeScript + Tailwind v4 + Motion 3D)"]
    IDB["IndexedDB (GrandRoyalePMS_IDB)"]
    Express["Express + Node.js API Gateway (:3000)"]
    SQLite["SQLite Relational DB (WAL Mode, 24 Tables)"]
    Py["Python 3.13 Intelligence Engine (pms_engine.py)"]
    Java["Java Module Hub & Web App Handler (JavaModuleHub.java)"]
    Cpp["C/C++17 Native Kernel (native_pms_engine.cpp / fast_tariff_calc.c)"]

    User <-->|"Offline Cache Sync"| IDB
    User <-->|"REST JSON + Auth Cookie"| Express
    Express <--> SQLite
    Express <-->|"JSON IPC / HTTP"| Py
    Express <-->|"Module Dispatch"| Java
    Express <-->|"Native Benchmark / GST"| Cpp
    Py -->|"Direct Read"| SQLite
```

## Core Layers
1. **Frontend UI/UX Layer (`src/`):**
   - **React 19 + TSX + Tailwind CSS v4 + Motion (`motion/react`)**
   - **3-Theme System:** `Liquid Glass` (frosted glassmorphism + animated liquid orbs + 3D perspective tilt), `Heritage Light`, and `Executive Dark`
   - **Client IndexedDB (`src/db/indexedDb.ts`):** Mirrors live SQLite snapshots (`rooms`, `reservations`, `transactions`) locally in the browser.
   - **Vanilla JS Bridge (`public/engine-bridge.js`):** Interactive 3D tilt physics helper.
2. **Backend API & Auth Gateway (`server/`):**
   - **Express + Node.js (`server/index.ts`):** HMAC-SHA256 cookie auth, Role-Based Access Control (`gm`, `front_desk`, `housekeeping`, `pos`, `accounts`), shift cash register tracking, and unified REST routers.
3. **Database Layer (`data/grand_royale_pms.sqlite`):**
   - Relational SQLite schema (`server/db/schema.ts`) covering Rooms, Reservations, Folios, KOTs, Inventory, Vendors, Purchase Orders, Maintenance Tickets, Expenses, Staff, Shifts, and Audit Logs.
4. **Self-Coded Polyglot Engines (`engines/`):**
   - **Python 3.13 (`engines/python/pms_engine.py`):** Self-coded logistic yield optimizer, 7-day occupancy/revenue forecaster, and financial anomaly auditor (zero 3rd-party APIs).
   - **Java (`engines/java/com/grandroyale/hub/`):** `JavaModuleHub.java` & `PlatformWebAppHandler.java` for platform module registry and dispatch.
   - **C / C++17 (`engines/cpp/native_pms_engine.cpp`, `engines/c/fast_tariff_calc.c`):** 64-bit bitmask overlap benchmark, Indian GST slab solver, and FNV-1a checksum kernel.
