# Self-Coded Polyglot Engines Documentation

All engines inside `engines/` are **100% self-coded** using standard language runtimes with zero 3rd-party AI/model URLs.

## 1. Python 3.13 + Pandas + NumPy Intelligence Engine (`engines/python/pms_engine.py`)
- **Models:** Vectorized NumPy + Pandas DataFrame Logistic Elasticity Yield Recommender (`requirements.txt`), 7-Day Pipeline Forecaster, Inventory/Folio Anomaly Auditor, plus `security_scanner.py` (Antivirus & AST Bug Finder).
- **Install Data Stack:** `pip install -r requirements.txt` (`numpy`, `pandas`)
- **Run CLI:** `python engines/python/pms_engine.py --cli all`
- **Run HTTP Server:** `python engines/python/pms_engine.py` (listens on `127.0.0.1:5001`)

## 2. Java Module Hub & Platform Web App Handler (`engines/java/`)
- **Files:** `JavaModuleHub.java`, `PlatformWebAppHandler.java`
- **Compile:** `javac -d engines/java/out engines/java/com/grandroyale/hub/*.java`
- **Run CLI:** `java -cp engines/java/out com.grandroyale.hub.JavaModuleHub --cli`
- **Run HTTP Server:** `java -cp engines/java/out com.grandroyale.hub.JavaModuleHub` (`127.0.0.1:8081`)

## 3. C / C++17 Native Engines (`engines/cpp/`, `engines/c/`)
- **Compile C++17:** `g++ -O2 -std=c++17 engines/cpp/native_pms_engine.cpp -o engines/cpp/native_pms_engine.exe`
- **Compile C99:** `gcc -O2 -std=c99 engines/c/fast_tariff_calc.c -o engines/c/fast_tariff_calc.exe`
- **Run:** `./engines/cpp/native_pms_engine.exe 8500 3 3200 52 80`
