# ShopEase

A modular full-stack e-commerce web application built with **Flask**, **SQLite**, **Tailwind CSS**, and **ES Modules**.

## Local Setup (macOS)

```bash
cd shopease
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
python app.py
```

Open `http://127.0.0.1:5000` in your browser.

## Running Tests

```bash
pip install -r requirements-dev.txt
pytest
```

## Production Deployment

Set `SHOPEASE_SECRET_KEY` and `FLASK_DEBUG=false` in your environment, then run with Gunicorn:

```bash
SHOPEASE_SECRET_KEY="your-long-random-secret" FLASK_DEBUG=false gunicorn -w 4 -b 0.0.0.0:8000 app:app
```
