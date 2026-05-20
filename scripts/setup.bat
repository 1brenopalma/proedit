@echo off
REM One-shot setup for ProEdit on Windows.
REM Creates a Python venv, installs backend deps, installs frontend deps.

setlocal
pushd "%~dp0\.."

echo === Creating Python venv (.venv) ===
if not exist ".venv" (
    py -3.12 -m venv .venv || python -m venv .venv
)
call ".venv\Scripts\activate.bat"

echo === Upgrading pip ===
python -m pip install --upgrade pip wheel

echo === Installing PyTorch (CUDA 12.1 build) ===
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu121

echo === Installing backend requirements ===
pip install -r backend\requirements.txt

echo === Installing frontend deps ===
pushd frontend
call npm install
popd

echo.
echo Setup complete. Run scripts\start.bat to launch.
popd
endlocal
