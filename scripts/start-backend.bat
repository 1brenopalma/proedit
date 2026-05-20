@echo off
pushd "%~dp0\.."
call .venv\Scripts\activate.bat
cd backend
python main.py
popd
