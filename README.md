# ShopEase

[![Live Demo](https://img.shields.io/badge/Live%20Demo-shopease--1gp6.onrender.com-642444?style=for-the-badge)](https://shopease-1gp6.onrender.com/)

A modular full-stack e-commerce web application built with **Flask**, **SQLite**, **Tailwind CSS**, and **ES Modules**.

- **Live Website:** [https://shopease-1gp6.onrender.com/](https://shopease-1gp6.onrender.com/)
- **Demo Account:** `aarav@shopease.demo` / `demo1234` (or use the 1-Click Demo Login button)

## Screenshots

### Storefront & Brand Spotlight
![ShopEase Storefront & Brand Spotlight](docs/home.png)

### Faceted Search & Product Results
![ShopEase Faceted Search & Product Results](docs/search.png)

## Local Setup (macOS)

```bash
cd shopease
python3 -m venv venv
venv/bin/pip install -r requirements.txt
cp .env.example .env
venv/bin/python -m flask --app app run --debug --port 5001
```

Open `[http://127.0.0.1:5001](http://127.0.0.1:5001)` in your browser.

## Running Tests

```bash
venv/bin/pip install -r requirements-dev.txt
venv/bin/python -m pytest -v
```

## Production Deployment (Render / Gunicorn)

Set `SECRET_KEY` and `PRODUCTION=1` in your environment, then start with Gunicorn:

```bash
gunicorn --bind 0.0.0.0:$PORT wsgi:app
```
