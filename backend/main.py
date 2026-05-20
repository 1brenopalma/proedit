"""Entry point: `python main.py` to run the dev server."""
import uvicorn

if __name__ == "__main__":
    uvicorn.run("proedit.api:app", host="127.0.0.1", port=8000, reload=False)
