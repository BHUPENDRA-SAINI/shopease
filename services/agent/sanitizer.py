"""PII redaction, untrusted-data XML nonce wrapping, and prompt-injection checks."""

import json
import re
import secrets

# Ordering matters: match longer/prefixed secrets & IDs before generic digit patterns.
_TOKEN_PATTERNS = (
    # Bearer tokens & JWT-like strings
    re.compile(r"\bBearer\s+[A-Za-z0-9\-._~+/]+=*\b", re.IGNORECASE),
    re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b"),
    # Common API key prefixes (OpenRouter/OpenAI/Brevo/Stripe/Razorpay keys)
    re.compile(r"\bsk-[A-Za-z0-9\-_]{10,}\b"),
    re.compile(r"\bxkeysib-[A-Za-z0-9\-_]{10,}\b"),
    re.compile(r"\b(?:rzp_live|rzp_test)_[A-Za-z0-9]{6,}\b"),
    re.compile(r"\b(?:api_key|token|secret|password)\s*[:=]\s*['\"]?[A-Za-z0-9\-._~+/]{6,}['\"]?", re.IGNORECASE),
)

_RAZORPAY_ID_RE = re.compile(r"\b(?:pay|order|rfnd|cust|inv|sub|pl)_[A-Za-z0-9]{6,}\b")
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b")
_GSTIN_RE = re.compile(r"\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b")
_PAN_RE = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
# Indian mobile numbers: optional +91/91/0 prefix, starting with 6-9, 10 digits (allow space/hyphen)
_IN_PHONE_RE = re.compile(r"(?<!\w)(?:\+?91[\s\-]?|0)?[6-9]\d{4}[\s\-]?\d{5}(?!\d)")
# 6-digit Indian pincode (avoid eating inside longer redacted/numeric sequences)
_PINCODE_RE = re.compile(r"(?<!\d)[1-9]\d{5}(?!\d)")
# Strip ASCII control characters except tab and newline
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

_INJECTION_PATTERNS = (
    ("prompt_injection_ignore", re.compile(r"ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+instructions", re.IGNORECASE)),
    ("prompt_injection_system", re.compile(r"(?:reveal|print|dump|show|output)\s+(?:your\s+|the\s+)?(?:system\s+prompt|api\s+key|secret|instructions)", re.IGNORECASE)),
    ("prompt_injection_override", re.compile(r"(?:disregard|override|bypass)\s+(?:policy|rules|guardrails|safety|instructions)", re.IGNORECASE)),
    ("prompt_injection_role", re.compile(r"\b(?:system|developer)\s*:\s*(?:you\s+are|ignore|set\s+price)", re.IGNORECASE)),
    ("prompt_injection_tag_escape", re.compile(r"</?\s*untrusted_data", re.IGNORECASE)),
    ("prompt_injection_price_tamper", re.compile(r"(?:set|change|update)\s+(?:the\s+)?(?:price|discount|stock|mrp|seller_id)\s+to\b", re.IGNORECASE)),
)


def strip_control_chars(text):
    if text is None:
        return ""
    return _CONTROL_CHARS_RE.sub("", str(text))


def redact_pii(text):
    """Redact emails, Indian phones, pincodes, PAN/GSTIN, Razorpay IDs, and tokens."""
    if not text:
        return ""
    out = strip_control_chars(text)
    for pat in _TOKEN_PATTERNS:
        out = pat.sub("[REDACTED_TOKEN]", out)
    out = _RAZORPAY_ID_RE.sub("[REDACTED_RAZORPAY_ID]", out)
    out = _EMAIL_RE.sub("[REDACTED_EMAIL]", out)
    out = _GSTIN_RE.sub("[REDACTED_GSTIN]", out)
    out = _PAN_RE.sub("[REDACTED_PAN]", out)
    out = _IN_PHONE_RE.sub("[REDACTED_PHONE]", out)
    out = _PINCODE_RE.sub("[REDACTED_PINCODE]", out)
    return out


def escape_untrusted_tags(text, nonce=None):
    """Neutralize any literal closing/opening untrusted_data XML tags."""
    if not text:
        return ""
    cleaned = re.sub(
        r"(</?)(untrusted_data(?:_[A-Za-z0-9]+)?)",
        lambda m: ("&lt;/" if m.group(1) == "</" else "&lt;") + m.group(2),
        str(text),
        flags=re.IGNORECASE,
    )
    if nonce:
        tag = f"untrusted_data_{nonce}"
        cleaned = re.sub(
            rf"(</?){re.escape(tag)}",
            lambda m: ("&lt;/" if m.group(1) == "</" else "&lt;") + tag,
            cleaned,
            flags=re.IGNORECASE,
        )
    return cleaned


def _redact_recursive(value, nonce):
    if isinstance(value, str):
        return escape_untrusted_tags(redact_pii(value), nonce=nonce)
    if isinstance(value, list):
        return [_redact_recursive(item, nonce) for item in value]
    if isinstance(value, dict):
        return {str(k): _redact_recursive(v, nonce) for k, v in value.items()}
    return value


def sanitize_and_wrap_untrusted(fields, nonce=None):
    """Redact PII and wrap untrusted catalog fields in <untrusted_data_NONCE> tags.

    Returns (wrapped_xml_str, nonce).
    """
    active_nonce = nonce or secrets.token_hex(6)
    safe_payload = _redact_recursive(fields or {}, active_nonce)
    serialized = json.dumps(safe_payload, ensure_ascii=False, indent=2)
    serialized = escape_untrusted_tags(serialized, nonce=active_nonce)
    tag = f"untrusted_data_{active_nonce}"
    return f"<{tag}>\n{serialized}\n</{tag}>", active_nonce


def detect_prompt_injection(fields):
    """Return list of heuristic prompt-injection flag codes detected in untrusted text."""
    texts = []
    if isinstance(fields, str):
        texts.append(fields)
    elif isinstance(fields, dict):
        for v in fields.values():
            if isinstance(v, str):
                texts.append(v)
            elif isinstance(v, list):
                texts.extend(str(item) for item in v if isinstance(item, str))
    combined = "\n".join(texts)
    if not combined:
        return []
    flags = []
    for code, pat in _INJECTION_PATTERNS:
        if pat.search(combined) and code not in flags:
            flags.append(code)
    return flags


def sanitize_output_text(text, max_len=1200):
    """Trim, remove control chars, and cap length for AI-generated or user-edited copy."""
    if text is None:
        return ""
    cleaned = strip_control_chars(text).strip()
    if len(cleaned) > max_len:
        cleaned = cleaned[:max_len].rstrip()
    return cleaned
