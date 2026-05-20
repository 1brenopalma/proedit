@echo off
REM Start backend and frontend in two terminals.
pushd "%~dp0\.."
start "ProEdit backend" cmd /k ".venv\Scripts\activate.bat && cd backend && python main.py"
start "ProEdit frontend" cmd /k "cd frontend && npm run dev"
popd
