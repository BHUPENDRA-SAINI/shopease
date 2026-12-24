"""Transactional HTTPS email delivery service for ShopEase (Brevo primary, Resend optional)."""

import json
import logging
import re
import urllib.error
import urllib.request

from config import _clean_env, is_production_env

logger = logging.getLogger(__name__)

BREVO_EMAIL_URL = "https://api.brevo.com/v3/smtp/email"
RESEND_EMAIL_URL = "https://api.resend.com/emails"
REQUEST_TIMEOUT_SECONDS = 10


def _extract_email_address(raw_value):
    """Extract bare email address from either 'Name <a@b.com>' or 'a@b.com'."""
    val = (raw_value or "").strip()
    match = re.search(r"<([^>]+)>", val)
    return (match.group(1) if match else val).strip()


def get_email_config():
    """Read email provider settings from environment variables."""
    brevo_key = _clean_env("BREVO_API_KEY")
    resend_key = _clean_env("RESEND_API_KEY")
    from_email = _clean_env("MAIL_FROM_EMAIL") or _extract_email_address(_clean_env("MAIL_FROM"))
    from_name = _clean_env("MAIL_FROM_NAME") or "ShopEase"

    if brevo_key:
        provider = "brevo"
        api_key = brevo_key
        missing = [] if from_email else ["MAIL_FROM_EMAIL"]
        configured = bool(brevo_key and from_email)
    elif resend_key:
        provider = "resend"
        api_key = resend_key
        missing = [] if from_email else ["MAIL_FROM_EMAIL"]
        configured = bool(resend_key and from_email)
    else:
        provider = "console"
        api_key = ""
        missing = ["BREVO_API_KEY"]
        if not from_email:
            missing.append("MAIL_FROM_EMAIL")
        configured = False

    return {
        "provider": provider,
        "api_key": api_key,
        "from_email": from_email,
        "from_name": from_name,
        "configured": configured,
        "missing_vars": missing,
    }


def get_email_config_status():
    """Return safe diagnostic info for GET /api/admin/email-status (never leaks secrets)."""
    cfg = get_email_config()
    return {
        "provider": cfg["provider"],
        "configured": bool(cfg["configured"]),
        "from_email": cfg["from_email"],
        "missing_vars": cfg["missing_vars"],
    }


def build_otp_email_content(otp):
    """Build branded ShopEase HTML and plain-text OTP email bodies."""
    subject = f"Your ShopEase Password Reset Code: {otp}"
    text_body = (
        f"Your ShopEase password reset code is: {otp}\n\n"
        "This code is valid for 10 minutes.\n"
        "If you didn't request this, you can safely ignore this email.\n\n"
        "— ShopEase Security"
    )
    html_body = (
        "<!DOCTYPE html>"
        "<html lang='en'><body style='margin:0;padding:24px;background:#E4E4EC;"
        "font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#0C0C14;'>"
        "<div style='max-width:480px;margin:0 auto;background:#FFFFFF;border-radius:16px;"
        "overflow:hidden;border:1px solid #D6D6E2;'>"
        "<div style='background:linear-gradient(135deg,#0C0C14 0%,#44142C 55%,#642444 100%);"
        "padding:24px;text-align:center;'>"
        "<div style='font-size:22px;font-weight:800;color:#FFFFFF;letter-spacing:-0.02em;'>ShopEase</div>"
        "<div style='font-size:12px;color:#D9B06C;margin-top:4px;font-weight:600;"
        "letter-spacing:0.06em;text-transform:uppercase;'>Password Reset Code</div>"
        "</div>"
        "<div style='padding:28px 24px;text-align:center;'>"
        "<p style='margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;'>"
        "Use the 6-digit verification code below to reset your ShopEase account password:"
        "</p>"
        "<div style='display:inline-block;padding:14px 28px;border-radius:12px;"
        "background:#F4F4F8;border:2px solid #642444;font-family:SFMono-Regular,Menlo,Consolas,monospace;"
        f"font-size:32px;font-weight:800;letter-spacing:0.28em;color:#44142C;'>{otp}</div>"
        "<p style='margin:18px 0 6px;font-size:13px;font-weight:700;color:#0C0C14;'>"
        "Valid for 10 minutes"
        "</p>"
        "<p style='margin:0;font-size:12px;line-height:1.5;color:#64748B;'>"
        "If you didn't request this, you can safely ignore this email."
        "</p>"
        "</div>"
        "</div></body></html>"
    )
    return subject, html_body, text_body


def _redact(text, secret):
    cleaned = str(text or "")
    if secret and len(secret) >= 4:
        cleaned = cleaned.replace(secret, "[redacted]")
    return cleaned[:500]


def _post_json(url, headers, payload, api_key):
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT_SECONDS) as resp:
            status = getattr(resp, "status", 200)
            body = resp.read().decode("utf-8", errors="replace") if hasattr(resp, "read") else ""
            if 200 <= status < 300:
                return True, None, 200
            logger.error("Email provider returned HTTP %s from %s: %s", status, url, _redact(body, api_key))
            return False, "Failed to send OTP email. Please try again shortly.", 502
    except urllib.error.HTTPError as exc:
        try:
            body = exc.read().decode("utf-8", errors="replace")
        except Exception:
            body = str(exc)
        logger.error("Email provider HTTP %s error from %s: %s", exc.code, url, _redact(body, api_key))
        return False, "Failed to send OTP email. Please try again shortly.", 502
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        logger.error("Email provider network error calling %s: %s", url, _redact(exc, api_key))
        return False, "Failed to send OTP email. Please try again shortly.", 502


def send_password_reset_otp_email(to_email, otp):
    """Send a 6-digit password reset OTP email via Brevo or Resend HTTPS API.

    Returns (ok: bool, error_message: str | None, http_status: int).
    """
    cfg = get_email_config()
    subject, html_body, text_body = build_otp_email_content(otp)

    if cfg["provider"] == "brevo":
        if not cfg["configured"]:
            return False, "Email service is not configured on the server. Set BREVO_API_KEY and MAIL_FROM_EMAIL.", 503
        payload = {
            "sender": {"name": cfg["from_name"], "email": cfg["from_email"]},
            "to": [{"email": to_email}],
            "subject": subject,
            "htmlContent": html_body,
            "textContent": text_body,
        }
        headers = {
            "api-key": cfg["api_key"],
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        return _post_json(BREVO_EMAIL_URL, headers, payload, cfg["api_key"])

    if cfg["provider"] == "resend":
        if not cfg["configured"]:
            return False, "Email service is not configured on the server. Set RESEND_API_KEY and MAIL_FROM_EMAIL.", 503
        payload = {
            "from": f"{cfg['from_name']} <{cfg['from_email']}>",
            "to": [to_email],
            "subject": subject,
            "html": html_body,
            "text": text_body,
        }
        headers = {
            "Authorization": f"Bearer {cfg['api_key']}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        return _post_json(RESEND_EMAIL_URL, headers, payload, cfg["api_key"])

    # No API key configured
    if is_production_env():
        return False, "Email service is not configured on the server. Set BREVO_API_KEY and MAIL_FROM_EMAIL.", 503

    logger.info("[DEV OTP] %s -> %s", to_email, otp)
    print(f"[DEV OTP] {to_email} -> {otp}", flush=True)
    return True, None, 200
